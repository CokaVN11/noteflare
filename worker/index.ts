import { Hono, type Context, type Next } from 'hono'
import { cors } from 'hono/cors'
import { getAccessUser, isAccessMissing, isAllowedEmail, LOCAL_HOSTS, type AccessEnv } from './auth'
import { d1Settings, isUnset, needsSetup, resolveAccess, runSetup, SetupError, TOKEN_URL } from './setup'
import { generateToken, hashToken, toApiToken, tokenPrefix, verifyToken, type TokenRow } from './tokens'
import { openApiSpec } from './openapi'
import { dispatchUpdate, selfUpdateRepo, UpdateDispatchError, versionInfo, type UpdateEnv } from './updates'
import { notifyLive } from './live'
import { isRateLimited, rateLimitedBody, RETRY_AFTER_S, type RateLimiter } from './rateLimit'
import { notifySettledNotes, type NotesSyncEnv } from './notesSync'
import { dropNoteReminders, parseSubscription, PUSH_CRON, removeSubscription, saveSubscription, sendDuePushes, isPushEndpoint, vapidKeys } from './push'
import { canonicalize, fetchPostMeta, parsePostUrl } from './posts'
import { buildPostNote, originalPostLink, textWithoutUrl } from './posts/note'
import { INDEX_BATCH, REINDEX_BATCH, indexNotes, indexStale, searchNotes } from './search'
import {
  BATCH_MAX_BYTES,
  BATCH_MAX_NOTES,
  ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_TOKENS_PER_USER,
  NOTE_COLORS,
  NOTE_LIMITS,
  isTimestamp,
  POST_LIMITS,
  SEARCH_LIMITS,
  type BatchNoteItem,
  type BatchResult,
  type CreateTokenBody,
  type CreateTokenResponse,
  type MeResponse,
  type NoteRecord,
  type PutNoteBody,
  type ReindexResponse,
  type SavePostBody,
  type SavePostResponse,
  type SearchResponse,
  type TokenScope,
} from '../shared/types'

interface Env extends AccessEnv, UpdateEnv, NotesSyncEnv {
  DB: D1Database
  ASSETS: Fetcher
  /** Optional R2 bucket for image attachments. Without it the feature is off. */
  ATTACHMENTS?: R2Bucket
  /** Optional Workers AI binding. Without it, search matches text only, in the browser. */
  AI?: Ai
  /** Durable Object namespace for live sync. Without it other devices pick changes up by polling. */
  LIVE?: DurableObjectNamespace
  /** Optional per-IP limits (wrangler.jsonc `ratelimits`). Without them nothing is limited. */
  TOKEN_LIMITER?: RateLimiter
  SETUP_LIMITER?: RateLimiter
}

export { LiveSync } from './liveObject'

type Vars = { user: string; scope: TokenScope; via: 'session' | 'token' }
type Ctx = Context<{ Bindings: Env; Variables: Vars }>

const ID_RE = /^[0-9a-f-]{36}$/i
const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const NOTE_COLUMNS =
  'id, title, body, color, labels, reminder, imported_created_at, imported_updated_at, extra, pinned, archived, trashed_at, position, version, created_at, updated_at'

/**
 * Two mounts of the same routes:
 * - /api      — the web app. Authenticated by Cloudflare Access (browser session).
 * - /api/v1   — the public API for other clients. Authenticated by personal access
 *               tokens (`Authorization: Bearer nf_…`), never by cookies, so it is
 *               safe to open to any origin with CORS.
 */
const api = new Hono<{ Bindings: Env; Variables: Vars }>()
const isV1 = (c: Ctx) => c.req.path.startsWith('/api/v1/')

api.use('*', async (c, next) => {
  const access = await accessFor(c)
  if (isV1(c)) {
    const m = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '')
    if (!m) return unauthorized(c, 'unauthorized', 'Send a NoteFlare API token: Authorization: Bearer nf_…')
    if (await isRateLimited(c.env.TOKEN_LIMITER, c.req.raw)) return tooMany(c)
    const t = await verifyToken(c.env.DB, m[1], c.executionCtx)
    // A token stops working when its owner is removed from ALLOWED_EMAILS.
    if (!t || !isAllowedEmail(t.user, access)) return unauthorized(c, 'invalid_token', 'This token is unknown, revoked or expired.')
    c.set('user', t.user)
    c.set('scope', t.scope)
    c.set('via', 'token')
  } else {
    const user = await getAccessUser(c.req.raw, access)
    if (!user) {
      // Tell a first-time deployer apart from an expired session (see isAccessMissing);
      // `setup` sends a new deployment to the in-app setup instead of a guide.
      const reason = isAccessMissing(c.req.raw, access) ? { reason: 'access_not_set_up', setup: canSetUp(c, access) } : {}
      return c.json({ error: 'unauthorized', ...reason }, 401)
    }
    c.set('user', user)
    c.set('scope', 'write')
    c.set('via', 'session')
  }

  // A JSON body forces a CORS preflight for cross-site requests, which blocks
  // form/text-plain CSRF against the cookie-authenticated web API.
  if (c.req.method === 'POST' && !c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return c.json({ error: 'unsupported_media_type', message: 'Send JSON with Content-Type: application/json.' }, 415)
  }

  await next()
  // Attachments are immutable and set their own private caching.
  // (a WebSocket upgrade response has immutable headers)
  if (c.res.status !== 101 && !c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
})

function tooMany(c: Context) {
  return c.json(rateLimitedBody, 429, { 'Retry-After': String(RETRY_AFTER_S) })
}

function unauthorized(c: Ctx, error: string, message: string) {
  return c.json({ error, message }, 401, { 'WWW-Authenticate': 'Bearer realm="noteflare"' })
}

const needWrite = async (c: Ctx, next: Next) => {
  if (c.get('scope') !== 'write') {
    return c.json({ error: 'forbidden', message: 'This token is read-only. Create a token with write access.' }, 403)
  }
  await next()
}

/** Things only the signed-in owner may do in the browser: managing tokens. */
const sessionOnly = async (c: Ctx, next: Next) => {
  if (c.get('via') !== 'session') {
    return c.json({ error: 'forbidden', message: 'Only available from the NoteFlare web app.' }, 403)
  }
  await next()
}

/** Embeds notes after the response is sent. Never fails the write that triggered it: the next search or reindex catches up. */
const indexLater = (c: Ctx, work: Promise<unknown>) => c.executionCtx.waitUntil(work.catch((err) => console.error('search index failed', err)))

// ---------- User ----------

// This deployment's version and, unless disabled, the newest release on GitHub.
api.get('/version', async (c) => {
  const info = await versionInfo(c.env, { force: c.req.query('refresh') === '1' })
  return c.json({ ...info, canUpdate: c.get('via') === 'session' && !!selfUpdateRepo(c.env) })
})

// "Update now": runs the update workflow in the deployment's own GitHub repository.
// The GitHub token stays in the Worker; only the signed-in owner can start it.
api.post('/update', sessionOnly, async (c) => {
  if (!selfUpdateRepo(c.env)) return c.json({ error: 'not_configured', message: 'Set GITHUB_UPDATE_TOKEN and GITHUB_UPDATE_REPO first.' }, 404)
  try {
    await dispatchUpdate(c.env)
    return c.json({ ok: true }, 202)
  } catch (e) {
    const status = e instanceof UpdateDispatchError ? e.status : 0
    return c.json({ error: 'update_failed', message: `GitHub refused to start the update (${status || 'no answer'}). Check the token and repository.` }, 502)
  }
})

api.get('/me', (c) =>
  c.json<MeResponse>({
    email: c.get('user'),
    auth: c.get('via'),
    scope: c.get('scope'),
    attachments: !!c.env.ATTACHMENTS,
  }),
)

// ---------- Live sync ----------

// WebSocket for the web app: the user's other open devices hear about changes (ids and versions only).
api.get('/live', sessionOnly, async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.json({ error: 'upgrade_required' }, 426)
  // Browsers send the cookie with cross-site socket upgrades: only our own pages may connect.
  let originHost = ''
  try {
    originHost = new URL(c.req.header('Origin') ?? '').host
  } catch {
    // no or malformed Origin
  }
  if (!originHost || originHost !== new URL(c.req.url).host) return c.json({ error: 'forbidden' }, 403)
  if (!c.env.LIVE) return c.json({ error: 'live_disabled' }, 501)
  const stub = c.env.LIVE.get(c.env.LIVE.idFromName(c.get('user')))
  return stub.fetch(new Request('https://live/connect', c.req.raw))
})

// ---------- Notes ----------

/** Notes changed after `since` (server ms timestamp), oldest first. `since=0` returns everything. */
api.get('/notes', async (c) => {
  const since = Number(c.req.query('since') ?? 0) || 0
  const { results } = await c.env.DB.prepare(
    `SELECT ${NOTE_COLUMNS} FROM notes WHERE user_id = ? AND updated_at > ? ORDER BY updated_at`,
  )
    .bind(c.get('user'), since)
    .all<NoteRow>()
  return c.json<NoteRecord[]>(results.map(toNote))
})

/** Ids and versions of every note, so clients can drop notes deleted on another device. */
api.get('/notes/index', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, version FROM notes WHERE user_id = ?')
    .bind(c.get('user'))
    .all<{ id: string; version: number }>()
  return c.json(results)
})

api.get('/notes/:id', async (c) => {
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'bad_request' }, 400)
  const row = await getNote(c.env.DB, c.get('user'), id)
  return row ? c.json<NoteRecord>(toNote(row)) : c.json({ error: 'not_found' }, 404)
})

api.put('/notes/:id', needWrite, async (c) => {
  const id = c.req.param('id') ?? ''
  const body = await c.req.json<PutNoteBody>().catch(() => null)
  if (!ID_RE.test(id) || !isValidNoteBody(body) || !Number.isInteger(body.baseVersion)) {
    return c.json({ error: 'bad_request' }, 400)
  }
  const user = c.get('user')
  const now = Date.now()
  const fields = [body.title, body.body, body.color, JSON.stringify(body.labels), ...optionalFields(body)] as const
  const flags = [body.pinned ? 1 : 0, body.archived ? 1 : 0, body.trashedAt, body.position] as const

  const res =
    body.baseVersion === 0
      ? await c.env.DB.prepare(
          `INSERT INTO notes (id, user_id, title, body, color, labels, reminder, imported_created_at, imported_updated_at, extra, pinned, archived, trashed_at, position, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(user_id, id) DO NOTHING`,
        )
          .bind(id, user, ...fields, ...flags, now, now)
          .run()
      : await c.env.DB.prepare(
          `UPDATE notes SET title = ?, body = ?, color = ?, labels = ?, reminder = ?, imported_created_at = ?, imported_updated_at = ?, extra = ?,
             pinned = ?, archived = ?, trashed_at = ?, position = ?, version = version + 1, updated_at = ?
           WHERE user_id = ? AND id = ? AND version = ?`,
        )
          .bind(...fields, ...flags, now, user, id, body.baseVersion)
          .run()

  const row = await getNote(c.env.DB, user, id)
  if (!res.meta.changes) {
    // Conflict: return the current server copy so the client can resolve it.
    return row ? c.json({ error: 'conflict', current: toNote(row) }, 409) : c.json({ error: 'not_found' }, 404)
  }
  // A note moved to the trash stops reminding.
  if (body.trashedAt !== null) await dropNoteReminders(c.env.DB, user, id).catch(() => {}) // the push tables may not exist yet
  indexLater(c, indexNotes(c.env, user, [id]))
  notifyLive(c.env, c.executionCtx, user, [{ id, version: row!.version }])
  return c.json<NoteRecord>(toNote(row!))
})

/**
 * Create many notes in one call (used by Markdown import).
 * Runs as one D1 batch (a single transaction); ids that already exist are skipped.
 */
api.post('/notes/batch', needWrite, async (c) => {
  const len = Number(c.req.header('Content-Length') ?? 0)
  if (len > BATCH_MAX_BYTES) return c.json({ error: 'too_large' }, 413)

  const body = await c.req.json<{ notes: BatchNoteItem[] }>().catch(() => null)
  const notes = body?.notes
  if (!Array.isArray(notes) || notes.length === 0 || notes.length > BATCH_MAX_NOTES) {
    return c.json({ error: 'bad_request' }, 400)
  }
  for (const n of notes) {
    if (!isValidNoteBody(n) || !ID_RE.test(n.id)) return c.json({ error: 'bad_request' }, 400)
  }
  if (new Set(notes.map((n) => n.id)).size !== notes.length) return c.json({ error: 'bad_request' }, 400)

  const user = c.get('user')
  const now = Date.now()
  const stmt = c.env.DB.prepare(
    `INSERT INTO notes (id, user_id, title, body, color, labels, reminder, imported_created_at, imported_updated_at, extra, pinned, archived, trashed_at, position, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(user_id, id) DO NOTHING`,
  )
  const results = await c.env.DB.batch(
    notes.map((n) =>
      stmt.bind(
        n.id,
        user,
        n.title,
        n.body,
        n.color,
        JSON.stringify(n.labels),
        ...optionalFields(n),
        n.pinned ? 1 : 0,
        n.archived ? 1 : 0,
        n.trashedAt,
        n.position,
        now,
        now,
      ),
    ),
  )

  const out: BatchResult = { created: [], skipped: [] }
  results.forEach((r, i) => {
    if (r.meta.changes) out.created.push({ id: notes[i].id, version: 1, createdAt: now, updatedAt: now })
    else out.skipped.push(notes[i].id)
  })
  // Not embedded here: 40 inserts already use most of D1 Free's 50 queries per invocation. Searches and reindex pick the new notes up.
  notifyLive(c.env, c.executionCtx, user, out.created.map(({ id, version }) => ({ id, version })))
  return c.json(out)
})

/**
 * Save a shared social post as a note in the Posts folder. A post that is already saved
 * (same canonical link, not in the trash) is returned instead of saved again.
 * The page is fetched only for links on the platform allowlist (worker/posts/url.ts).
 */
api.post('/posts', needWrite, async (c) => {
  const body = await c.req.json<Partial<SavePostBody>>().catch(() => null)
  if (
    typeof body?.url !== 'string' ||
    body.url.length > POST_LIMITS.url ||
    (body.text !== undefined && (typeof body.text !== 'string' || body.text.length > POST_LIMITS.text))
  ) {
    return c.json({ error: 'bad_request' }, 400)
  }
  const url = body.url.trim()
  const target = parsePostUrl(url)
  if (!target) {
    return c.json({ error: 'unsupported_url', message: 'Send an https link to an Instagram, Facebook, TikTok or Threads post.' }, 400)
  }

  const meta = await fetchPostMeta(url) // never throws; a failed fetch leaves the link alone
  // A failed fetch echoes the link as shared; drop its tracking parameters so a retry still matches.
  const canonicalUrl = meta.canonicalUrl === url ? canonicalize(target.url, target.platform) : meta.canonicalUrl

  const user = c.get('user')
  const existing = await c.env.DB.prepare(
    `SELECT ${NOTE_COLUMNS} FROM notes WHERE user_id = ? AND trashed_at IS NULL AND instr(body, ?) > 0 ORDER BY created_at LIMIT 1`,
  )
    .bind(user, originalPostLink(canonicalUrl))
    .first<NoteRow>()
  if (existing) return c.json<SavePostResponse>({ ...toNote(existing), created: false })

  const note = buildPostNote({
    ...meta,
    canonicalUrl,
    host: target.url.hostname,
    text: textWithoutUrl(body.text, url),
  })
  const id = crypto.randomUUID()
  const now = Date.now()
  await c.env.DB.prepare(
    `INSERT INTO notes (id, user_id, title, body, color, labels, pinned, archived, trashed_at, position, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'default', ?, 0, 0, NULL, ?, 1, ?, ?)`,
  )
    .bind(id, user, note.title, note.body, JSON.stringify(note.labels), now, now, now)
    .run()
  indexLater(c, indexNotes(c.env, user, [id]))
  notifyLive(c.env, c.executionCtx, user, [{ id, version: 1 }])
  return c.json<SavePostResponse>({ ...toNote((await getNote(c.env.DB, user, id))!), created: true }, 201)
})

/** Delete forever (only notes already in the trash). */
api.delete('/notes/:id', needWrite, async (c) => {
  const user = c.get('user')
  const id = c.req.param('id') ?? ''
  const [res] = await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM notes WHERE user_id = ? AND id = ? AND trashed_at IS NOT NULL').bind(user, id),
    c.env.DB.prepare(
      'DELETE FROM note_embeddings WHERE user_id = ? AND note_id = ? AND NOT EXISTS (SELECT 1 FROM notes WHERE user_id = ? AND id = ?)',
    ).bind(user, id, user, id),
  ])
  if (!res.meta.changes) return c.json({ error: 'not_found' }, 404)
  await dropNoteReminders(c.env.DB, user, id).catch(() => {})
  notifyLive(c.env, c.executionCtx, user, [{ id, version: 0 }])
  return c.body(null, 204)
})

// ---------- Reminder notifications while the app is closed (web app only, opt-in per device) ----------
// Nothing is stored until a device turns the switch on. Then: its push subscription and, per
// reminder, the due time and the note id. Never a title or text (see worker/push.ts).

api.get('/push/key', sessionOnly, async (c) => {
  const vapid = await vapidKeys(c.env.DB, true)
  return c.json({ publicKey: vapid!.publicKey })
})

/** The device's subscription and its full list of upcoming reminders; rows not in the list are deleted. */
api.put('/push/subscription', sessionOnly, async (c) => {
  const body = parseSubscription(await c.req.json().catch(() => null))
  if (!body) return c.json({ error: 'bad_request' }, 400)
  const res = await saveSubscription(c.env.DB, c.get('user'), body, Date.now())
  if (!res.ok) return c.json({ error: res.error, message: 'Turn notifications off on another device first.' }, 409)
  return c.json({ reminders: res.reminders })
})

/** Switch off or sign-out: deletes the device's subscription and its reminder rows. */
api.post('/push/unsubscribe', sessionOnly, async (c) => {
  const body = await c.req.json<{ endpoint?: unknown }>().catch(() => null)
  if (!isPushEndpoint(body?.endpoint)) return c.json({ error: 'bad_request' }, 400)
  await removeSubscription(c.env.DB, c.get('user'), body.endpoint)
  return c.body(null, 204)
})

// ---------- Search ----------

/**
 * Notes by meaning. `available: false` (with status 200) means this deployment has no Workers AI or it
 * failed just now; the client then shows only what its own text match found.
 */
api.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim()
  const asked = Number(c.req.query('limit') ?? SEARCH_LIMITS.defaultResults)
  if (!q || q.length > SEARCH_LIMITS.query || !Number.isInteger(asked) || asked < 1) return c.json({ error: 'bad_request' }, 400)
  const user = c.get('user')
  const { AI } = c.env
  if (!AI) return c.json<SearchResponse>({ results: [], available: false })
  try {
    const results = await searchNotes({ DB: c.env.DB, AI }, user, q, Math.min(asked, SEARCH_LIMITS.results))
    // Notes written before search existed, or whose embedding failed, become searchable a few at a time.
    indexLater(c, indexStale(c.env, user, INDEX_BATCH))
    return c.json<SearchResponse>({ results, available: true })
  } catch (err) {
    console.error('search failed', err)
    return c.json<SearchResponse>({ results: [], available: false })
  }
})

/** Embeds the next batch of notes that have no current vector. Call until `remaining` is 0. */
api.post('/search/reindex', needWrite, async (c) => {
  try {
    return c.json<ReindexResponse>({ ...(await indexStale(c.env, c.get('user'), REINDEX_BATCH)), available: !!c.env.AI })
  } catch (err) {
    console.error('reindex failed', err)
    return c.json<ReindexResponse>({ indexed: 0, remaining: 0, available: false })
  }
})

// ---------- Attachments ----------
// Files in R2, one object per attachment under the owner's own prefix. An image of a type in
// ATTACHMENT_TYPES is stored and served as that type. Any other file is stored with its name
// and declared type on the side but always served as a download (octet-stream, attachment),
// so an uploaded page or script can never run on this origin.

const blobKey = (c: Ctx, id: string) => `${c.get('user')}/${id}`
const isImageType = (v: unknown): v is (typeof ATTACHMENT_TYPES)[number] => (ATTACHMENT_TYPES as readonly unknown[]).includes(v)
const noAttachments = (c: Ctx) =>
  c.json({ error: 'attachments_disabled', message: 'This deployment has no storage for attachments. Add the ATTACHMENTS R2 binding.' }, 501)

api.put('/blobs/:id', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  const declared = c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() || 'application/octet-stream'
  const type = isImageType(declared) ? declared : 'application/octet-stream'
  const name = fileNameHeader(c.req.header('X-File-Name'))
  const tooLarge = () => c.json({ error: 'too_large', message: `An attachment can be at most ${MAX_ATTACHMENT_BYTES} bytes.` }, 413)
  if (Number(c.req.header('Content-Length') ?? 0) > MAX_ATTACHMENT_BYTES) return tooLarge()
  const body = await c.req.arrayBuffer()
  if (!body.byteLength) return c.json({ error: 'invalid_body', message: 'Send the file as the request body.' }, 400)
  if (body.byteLength > MAX_ATTACHMENT_BYTES) return tooLarge()
  const customMetadata: Record<string, string> = {}
  if (type !== declared) customMetadata.type = declared.slice(0, 255)
  if (name) customMetadata.name = name
  await bucket.put(blobKey(c, id), body, { httpMetadata: { contentType: type }, ...(Object.keys(customMetadata).length ? { customMetadata } : {}) })
  return c.json({ id, size: body.byteLength }, 201)
})

api.get('/blobs/:id', async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  const object = await bucket.get(blobKey(c, id))
  if (!object) return c.json({ error: 'not_found' }, 404)
  const stored = object.httpMetadata?.contentType
  const image = isImageType(stored)
  const name = object.customMetadata?.name
  return new Response(object.body, {
    headers: {
      'Content-Type': image ? stored : 'application/octet-stream',
      ...(image ? {} : { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name ?? 'file')}` }),
      ...(name ? { 'X-File-Name': encodeURIComponent(name) } : {}),
      ...(object.customMetadata?.type ? { 'X-File-Type': object.customMetadata.type } : {}),
      'Content-Length': String(object.size),
      // The bytes for one id never change, and only its owner can ask for them.
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  })
})

api.delete('/blobs/:id', needWrite, async (c) => {
  const bucket = c.env.ATTACHMENTS
  if (!bucket) return noAttachments(c)
  const id = c.req.param('id') ?? ''
  if (!ID_RE.test(id)) return c.json({ error: 'invalid_id' }, 400)
  await bucket.delete(blobKey(c, id))
  return c.body(null, 204)
})

// ---------- API tokens (web app only) ----------

api.get('/tokens', sessionOnly, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, user_id, name, prefix, scope, created_at, last_used_at, expires_at
     FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC`,
  )
    .bind(c.get('user'))
    .all<TokenRow>()
  return c.json(results.map(toApiToken))
})

api.post('/tokens', sessionOnly, async (c) => {
  const body = await c.req.json<CreateTokenBody>().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const days = body?.expiresInDays
  if (
    !name ||
    name.length > 60 ||
    (body?.scope !== 'read' && body?.scope !== 'write') ||
    !(days === null || (Number.isInteger(days) && days! >= 1 && days! <= 3650))
  ) {
    return c.json({ error: 'bad_request' }, 400)
  }
  const user = c.get('user')
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ?')
    .bind(user)
    .first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_TOKENS_PER_USER) {
    return c.json({ error: 'too_many_tokens', message: `Revoke a token first (limit ${MAX_TOKENS_PER_USER}).` }, 409)
  }

  const token = generateToken()
  const now = Date.now()
  const row: TokenRow = {
    id: crypto.randomUUID(),
    user_id: user,
    name,
    prefix: tokenPrefix(token),
    scope: body!.scope,
    created_at: now,
    last_used_at: null,
    expires_at: days ? now + days * DAY_MS : null,
  }
  await c.env.DB.prepare(
    `INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(row.id, user, row.name, row.prefix, await hashToken(token), row.scope, row.created_at, row.expires_at)
    .run()
  return c.json<CreateTokenResponse>({ token, info: toApiToken(row) }, 201)
})

api.delete('/tokens/:id', sessionOnly, async (c) => {
  const res = await c.env.DB.prepare('DELETE FROM api_tokens WHERE user_id = ? AND id = ?')
    .bind(c.get('user'), c.req.param('id') ?? '')
    .run()
  return res.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
})

// ---------- App ----------

const app = new Hono<{ Bindings: Env; Variables: Vars }>()

// Hardening headers for API responses (the app's pages get theirs from public/_headers).
app.use('/api/*', async (c, next) => {
  await next()
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Frame-Options', 'DENY')
})

app.use(
  '/api/v1/*',
  cors({
    origin: '*',
    allowHeaders: ['Authorization', 'Content-Type', 'X-File-Name', 'CF-Access-Client-Id', 'CF-Access-Client-Secret'],
    allowMethods: ['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS'],
    maxAge: 86400,
  }),
)
// Public, no token needed: lets clients and code generators discover the API.
app.get('/api/v1/openapi.json', (c) => c.json(openApiSpec(new URL(c.req.url).origin)))
// No version here: with a Bypass policy this is public, and a version helps target old deployments.
app.get('/api/v1/health', (c) => c.json({ ok: true, api: 'v1' }))

// ---------- In-app setup of Cloudflare Access (see worker/setup.ts) ----------
// Public until it is done; it only accepts an API token from the account this deployment runs in.

/**
 * Access settings in effect: from wrangler.jsonc, or from D1 after the in-app setup.
 * Local development (DEV_USER_EMAIL on localhost, Access unset) skips the D1 lookup.
 */
async function accessFor(c: Ctx): Promise<AccessEnv> {
  const local = LOCAL_HOSTS.has(new URL(c.req.url).hostname)
  if (local && c.env.DEV_USER_EMAIL && (isUnset(c.env.ACCESS_TEAM_DOMAIN) || isUnset(c.env.ACCESS_AUD))) {
    return { ...c.env, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: isUnset(c.env.ALLOWED_EMAILS) ? '' : c.env.ALLOWED_EMAILS }
  }
  return resolveAccess(c.env, d1Settings(c.env.DB))
}

function canSetUp(c: Ctx, access: AccessEnv) {
  return needsSetup(access) && !LOCAL_HOSTS.has(new URL(c.req.url).hostname)
}

app.get('/api/setup', async (c) => {
  c.header('Cache-Control', 'no-store')
  const access = await accessFor(c)
  if (!canSetUp(c, access)) return c.json({ needed: false })
  return c.json({ needed: true, host: new URL(c.req.url).hostname, emails: access.ALLOWED_EMAILS ?? '', tokenUrl: TOKEN_URL })
})

app.post('/api/setup', async (c) => {
  c.header('Cache-Control', 'no-store')
  if (await isRateLimited(c.env.SETUP_LIMITER, c.req.raw)) return tooMany(c)
  if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return c.json({ error: 'unsupported_media_type' }, 415)
  }
  if (!canSetUp(c, await accessFor(c))) {
    return c.json({ error: 'already_set_up', message: 'The login is already set up. Reload the page to sign in.' }, 409)
  }
  const body = await c.req.json<{ token?: unknown; emails?: unknown }>().catch(() => null)
  if (typeof body?.token !== 'string' || typeof body?.emails !== 'string') {
    return c.json({ error: 'bad_request', message: 'Send token and emails.' }, 400)
  }
  try {
    const teamDomain = await runSetup(d1Settings(c.env.DB), new URL(c.req.url).hostname, body.token, body.emails)
    return c.json({ ok: true, teamDomain })
  } catch (e) {
    if (e instanceof SetupError) return c.json({ error: e.code, message: e.message, detail: e.detail }, 400)
    throw e
  }
})

app.route('/api/v1', api)
app.route('/api', api)
app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'internal' }, 500)
})

// ---------- helpers ----------

interface NoteRow {
  id: string
  title: string
  body: string
  color: string
  labels: string
  reminder: number | null
  imported_created_at: number | null
  imported_updated_at: number | null
  extra: string | null
  pinned: number
  archived: number
  trashed_at: number | null
  position: number
  version: number
  created_at: number
  updated_at: number
}

function getNote(db: D1Database, user: string, id: string) {
  return db
    .prepare(
      `SELECT ${NOTE_COLUMNS} FROM notes WHERE user_id = ? AND id = ?`,
    )
    .bind(user, id)
    .first<NoteRow>()
}

function toNote(r: NoteRow): NoteRecord {
  return {
    id: r.id,
    title: r.title,
    body: r.body,
    color: r.color as NoteRecord['color'],
    labels: JSON.parse(r.labels) as string[],
    ...(r.reminder !== null ? { reminder: r.reminder } : {}),
    ...(r.imported_created_at !== null ? { importedCreatedAt: r.imported_created_at } : {}),
    ...(r.imported_updated_at !== null ? { importedUpdatedAt: r.imported_updated_at } : {}),
    ...(r.extra ? { extra: JSON.parse(r.extra) as Record<string, unknown> } : {}),
    pinned: !!r.pinned,
    archived: !!r.archived,
    trashedAt: r.trashed_at,
    position: r.position,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

function isValidNoteBody(b: unknown): b is Omit<PutNoteBody, 'baseVersion'> & { baseVersion?: number } {
  if (!b || typeof b !== 'object') return false
  const n = b as Record<string, unknown>
  return (
    typeof n.title === 'string' &&
    n.title.length <= NOTE_LIMITS.title &&
    typeof n.body === 'string' &&
    n.body.length <= NOTE_LIMITS.body &&
    (NOTE_COLORS as readonly unknown[]).includes(n.color) &&
    Array.isArray(n.labels) &&
    n.labels.length <= NOTE_LIMITS.labels &&
    n.labels.every((l) => typeof l === 'string' && l.length <= NOTE_LIMITS.label) &&
    typeof n.pinned === 'boolean' &&
    typeof n.archived === 'boolean' &&
    typeof n.position === 'number' &&
    Number.isFinite(n.position) &&
    (n.trashedAt === null || (typeof n.trashedAt === 'number' && Number.isFinite(n.trashedAt))) &&
    (n.reminder === undefined || isTimestamp(n.reminder)) &&
    (n.importedCreatedAt === undefined || isTimestamp(n.importedCreatedAt)) &&
    (n.importedUpdatedAt === undefined || isTimestamp(n.importedUpdatedAt)) &&
    (n.extra === undefined || isExtra(n.extra))
  )
}

/** Fields a newer app wrote: a plain JSON object of reasonable size. */
function isExtra(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v) && JSON.stringify(v).length <= NOTE_LIMITS.extra
}

/** The optional columns of a note body, in column order: reminder, imported dates, extra. */
function optionalFields(n: { reminder?: number; importedCreatedAt?: number; importedUpdatedAt?: number; extra?: Record<string, unknown> }) {
  const extra = n.extra && Object.keys(n.extra).length ? JSON.stringify(n.extra) : null
  return [n.reminder ?? null, n.importedCreatedAt ?? null, n.importedUpdatedAt ?? null, extra] as const
}

/** The file name a client sent with an attachment (percent-encoded), cleaned to one plain line. */
function fileNameHeader(v: string | undefined): string | undefined {
  if (!v) return undefined
  try {
    const name = decodeURIComponent(v).replace(/[\u0000-\u001f\u007f/\\]/g, ' ').trim().slice(0, 255)
    return name || undefined
  } catch {
    return undefined
  }
}

export default {
  fetch: app.fetch,
  async scheduled(event, env) {
    // Every 5 minutes: reminders that are due. Without the tables (migration not applied) there is nothing to send.
    if (event.cron === PUSH_CRON) {
      const now = Date.now()
      await Promise.all([
        sendDuePushes(env.DB, now).catch((e) => console.error('push', e)),
        notifySettledNotes(env.DB, env, now).catch((e) => console.error('notes sync', e)),
      ])
      return
    }
    await env.DB.prepare('DELETE FROM notes WHERE trashed_at IS NOT NULL AND trashed_at < ?')
      .bind(Date.now() - TRASH_TTL_MS)
      .run()
    // Vectors left behind by an embedding job that finished after its note was deleted.
    await env.DB.prepare(
      'DELETE FROM note_embeddings WHERE NOT EXISTS (SELECT 1 FROM notes n WHERE n.user_id = note_embeddings.user_id AND n.id = note_embeddings.note_id)',
    ).run()
  },
} satisfies ExportedHandler<Env>
