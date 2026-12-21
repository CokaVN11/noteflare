/**
 * Semantic search: find notes by meaning, in any language the embedding model reads.
 *
 * A note's title and body are turned into a vector by Workers AI after the note is written
 * (`indexNotes`). A search embeds the query and ranks the owner's vectors by dot product
 * (`searchNotes`). Without the `AI` binding, or when Workers AI fails, nothing here is
 * required for the app to work: notes are still found by the text match in the browser.
 */
import type { SearchHit } from '../../shared/types'
import { encode, normalize, rank } from './vector'

export const EMBED_MODEL = '@cf/baai/bge-m3'
/**
 * Cosine similarity a note needs to count as a match. Measured against real bge-m3 on 9 short English and
 * Vietnamese notes and 6 queries: notes on the query's topic scored 0.52 to 0.72, unrelated notes 0.22 to 0.45,
 * with one unrelated note at 0.54. There is no clean gap, so 0.5 keeps every related note and lets a rare
 * borderline one in. Raise it for fewer extra results, lower it for more.
 */
export const MIN_SCORE = 0.5
/** Most notes embedded by one search call, so a search stays cheap on D1 Free (50 queries per invocation). */
export const INDEX_BATCH = 10
/** Most notes embedded by one POST /search/reindex. */
export const REINDEX_BATCH = 20
const EMBED_CHARS = 4000

export interface SearchEnv {
  DB: D1Database
  AI?: Ai
}

/** What is embedded for a note: title, then body, without image markup, cut to a size one model call handles well. */
export function embedText(title: string, body: string): string {
  const text = `${title}\n${body.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')}`.replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  return text.length > EMBED_CHARS ? [...text.slice(0, EMBED_CHARS)].join('') : text
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function embed(ai: Ai, texts: string[]): Promise<Float32Array[]> {
  const out = (await (ai as unknown as { run(model: string, input: unknown): Promise<unknown> }).run(EMBED_MODEL, { text: texts })) as { data?: number[][] } | null
  const data = out?.data
  if (!Array.isArray(data) || data.length !== texts.length || data.some((v) => !Array.isArray(v) || !v.length)) {
    throw new Error(`${EMBED_MODEL} returned no embeddings (keys: ${Object.keys(out ?? {}).join(', ') || 'none'})`)
  }
  return data.map(normalize)
}

interface IndexRow {
  id: string
  title: string
  body: string
  updated_at: number
  trashed_at: number | null
  content_hash: string | null
  model: string | null
  stored_at: number | null
}

/**
 * Stored for a note with nothing to embed. One byte, not zero: an empty blob is bound as NULL by some SQLite
 * drivers (Node 22) and then breaks the NOT NULL column. decode() reads one byte as a vector of length 0, which no query matches.
 */
const NO_VECTOR = new ArrayBuffer(1)

/**
 * Bring the stored vectors of these notes in line with the notes:
 * a note in the trash has none; a note whose text did not change since its vector was made keeps it
 * (only the version it belongs to moves up); any other note is embedded in one call to Workers AI.
 * A note with nothing to embed gets NO_VECTOR (a vector of length 0), so it is not looked at again until it changes.
 * Does nothing without the AI binding. Throws when Workers AI fails; callers decide what that means.
 */
export async function indexNotes(env: SearchEnv, user: string, ids: string[]): Promise<number> {
  if (!env.AI || !ids.length) return 0
  const { DB, AI } = env
  const { results } = await DB.prepare(
    `SELECT n.id, n.title, n.body, n.updated_at, n.trashed_at, e.content_hash, e.model, e.updated_at AS stored_at
     FROM notes n LEFT JOIN note_embeddings e ON e.user_id = n.user_id AND e.note_id = n.id
     WHERE n.user_id = ? AND n.id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(user, ...ids)
    .all<IndexRow>()

  const upsert = DB.prepare(
    `INSERT INTO note_embeddings (user_id, note_id, vec, model, content_hash, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, note_id) DO UPDATE SET vec = excluded.vec, model = excluded.model,
       content_hash = excluded.content_hash, updated_at = excluded.updated_at
     WHERE excluded.updated_at >= note_embeddings.updated_at`, // a slow job never overwrites the vector of a newer edit
  )
  const quick: D1PreparedStatement[] = []
  const todo: { row: IndexRow; text: string; hash: string }[] = []
  for (const row of results) {
    if (row.trashed_at !== null) {
      if (row.content_hash !== null) quick.push(DB.prepare('DELETE FROM note_embeddings WHERE user_id = ? AND note_id = ?').bind(user, row.id))
      continue
    }
    const text = embedText(row.title, row.body)
    const hash = await sha256(`${EMBED_MODEL}\n${text}`)
    if (row.content_hash === hash && row.model === EMBED_MODEL) {
      if ((row.stored_at ?? 0) < row.updated_at) {
        quick.push(DB.prepare('UPDATE note_embeddings SET updated_at = ? WHERE user_id = ? AND note_id = ? AND updated_at < ?').bind(row.updated_at, user, row.id, row.updated_at))
      }
    } else if (!text) quick.push(upsert.bind(user, row.id, NO_VECTOR, EMBED_MODEL, hash, row.updated_at))
    else todo.push({ row, text, hash })
  }
  if (quick.length) await DB.batch(quick)
  if (!todo.length) return 0

  const vectors = await embed(AI, todo.map((t) => t.text))
  await DB.batch(todo.map((t, i) => upsert.bind(user, t.row.id, encode(vectors[i]), EMBED_MODEL, t.hash, t.row.updated_at)))
  return todo.length
}

/** Notes that are not in the trash and have no current vector. */
const STALE = `FROM notes n LEFT JOIN note_embeddings e ON e.user_id = n.user_id AND e.note_id = n.id
  WHERE n.user_id = ? AND n.trashed_at IS NULL AND (e.note_id IS NULL OR e.updated_at < n.updated_at OR e.model <> ?)`

/** Embeds up to `limit` of the newest notes that have no current vector. `remaining` counts the ones still waiting. */
export async function indexStale(env: SearchEnv, user: string, limit: number): Promise<{ indexed: number; remaining: number }> {
  if (!env.AI) return { indexed: 0, remaining: 0 }
  const { results } = await env.DB.prepare(`SELECT n.id ${STALE} ORDER BY n.updated_at DESC LIMIT ?`).bind(user, EMBED_MODEL, limit).all<{ id: string }>()
  const indexed = await indexNotes(env, user, results.map((r) => r.id))
  const left = await env.DB.prepare(`SELECT COUNT(*) AS n ${STALE}`).bind(user, EMBED_MODEL).first<{ n: number }>()
  return { indexed, remaining: left?.n ?? 0 }
}

/** The owner's notes closest in meaning to `query`, best first. Notes in the trash never match. */
export async function searchNotes(env: SearchEnv & { AI: Ai }, user: string, query: string, limit: number): Promise<SearchHit[]> {
  const [q] = await embed(env.AI, [query])
  const { results } = await env.DB.prepare(
    `SELECT e.note_id AS id, e.vec FROM note_embeddings e
     JOIN notes n ON n.user_id = e.user_id AND n.id = e.note_id
     WHERE e.user_id = ? AND e.model = ? AND n.trashed_at IS NULL`,
  )
    .bind(user, EMBED_MODEL)
    .all<{ id: string; vec: ArrayBuffer | number[] }>()
  return rank(q, results, limit, MIN_SCORE).map((h) => ({ id: h.id, score: Math.round(h.score * 10_000) / 10_000 }))
}
