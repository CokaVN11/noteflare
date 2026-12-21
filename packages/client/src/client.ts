/**
 * NoteFlareClient — talk to a NoteFlare server from Node, Deno, Bun, browsers
 * and extensions. Notes are plain JSON: a token is all you need to read and
 * write them.
 */
import { mergeNotes, type MergeSide } from './merge.js'
import {
  ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  NOTE_COLORS,
  NOTE_LIMITS,
  type MeResponse,
  type NoteColor,
  type NoteRecord,
  type PutNoteBody,
  type ReindexResponse,
  type SavePostBody,
  type SavePostResponse,
  type SearchResponse,
} from './protocol.js'
import { noteMatches, searchTerms } from './search.js'

export interface ClientOptions {
  /** Your NoteFlare URL, e.g. "https://notes.example.com". */
  url: string
  /** A personal access token (nf_…) from Account → Integrations. */
  token: string
  /** Extra headers on every request, e.g. a Cloudflare Access service token. */
  headers?: Record<string, string>
  /** Custom fetch (tests, proxies). Defaults to the global fetch. */
  fetch?: typeof fetch
}

/** A note. `trashedAt` is ms since epoch, or null when the note is not in the trash. */
export type Note = NoteRecord

/** Fields you can set when creating or editing a note. */
export interface NoteInput {
  title?: string
  body?: string
  color?: NoteColor
  labels?: string[]
  /** When to remind (ms since epoch); `null` clears a reminder on update. */
  reminder?: number | null
  pinned?: boolean
  archived?: boolean
  position?: number
}

export interface ListOptions {
  /** Include archived notes (default false). */
  archived?: boolean
  /** Include notes in the trash (default false). */
  trashed?: boolean
  /** Only notes with this label. */
  label?: string
  /** Only notes whose title, body or labels contain every word, in any order; case and accents are ignored. */
  query?: string
}

export class NoteFlareError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
    public readonly body?: unknown,
  ) {
    super(message ?? `NoteFlare API error ${status} (${code})`)
    this.name = 'NoteFlareError'
  }
}

/** Thrown by `save()` when another device changed the same lines differently. */
export class ConflictError extends NoteFlareError {
  constructor(
    public readonly mine: Note,
    public readonly theirs: Note,
  ) {
    super(409, 'conflict', `"${mine.title || mine.id}" was changed elsewhere in a way that can't be merged automatically`)
    this.name = 'ConflictError'
  }
}

const MAX_ATTEMPTS = 4
/** Recent server versions remembered per note, so a stale edit can still find its common ancestor. */
const VERSIONS_KEPT = 8

export class NoteFlareClient {
  private readonly base: string
  private readonly doFetch: typeof fetch
  /** Recent server copies of each note, by version: common ancestors for three-way merges. */
  private readonly seen = new Map<string, Map<number, Note>>()

  constructor(private readonly opts: ClientOptions) {
    this.base = opts.url.replace(/\/+$/, '') + '/api/v1'
    this.doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  }

  // ------------------------------------------------------------ session

  /** Who the token belongs to, and whether it can write. */
  me(): Promise<MeResponse> {
    return this.request('GET', '/me')
  }

  // ------------------------------------------------------------ reading

  /** All notes, newest position first. Archived and trashed notes are left out unless asked for. */
  async list(opts: ListOptions = {}): Promise<Note[]> {
    const terms = searchTerms(opts.query ?? '')
    const notes = (await this.request<Note[]>('GET', '/notes?since=0')).map((n) => this.remember(n))
    return notes
      .filter((n) => (opts.trashed ? true : !n.trashedAt))
      .filter((n) => (opts.archived || n.trashedAt ? true : !n.archived))
      .filter((n) => (opts.label ? n.labels.includes(opts.label) : true))
      .filter((n) => noteMatches(n, terms))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.position - a.position)
  }

  async get(id: string): Promise<Note> {
    return this.remember(await this.request<Note>('GET', `/notes/${id}`))
  }

  /**
   * Incremental sync: notes changed after `cursor` (pass 0 the first time) and the
   * cursor to use next. Use `ids()` now and then to notice notes deleted elsewhere.
   */
  async changes(cursor = 0): Promise<{ notes: Note[]; cursor: number }> {
    const notes = (await this.request<Note[]>('GET', `/notes?since=${cursor}`)).map((n) => this.remember(n))
    return { notes, cursor: notes.reduce((max, n) => Math.max(max, n.updatedAt), cursor) }
  }

  /** Ids and versions of every note that exists on the server. */
  ids(): Promise<{ id: string; version: number }[]> {
    return this.request('GET', '/notes/index')
  }

  // ------------------------------------------------------------ search

  /**
   * Find notes by meaning, not only by words (any language Workers AI's multilingual model reads,
   * Vietnamese included). Returns note ids with a similarity score, best first, never notes in the
   * trash. `available: false` means this server has no Workers AI or it failed just now: the call
   * still succeeds, with no results, so fall back to matching the text of `list()` yourself.
   * Notes written before the server had Workers AI become searchable a few at a time, or all at once with `reindexSearch()`.
   */
  search(query: string, opts: { limit?: number } = {}): Promise<SearchResponse> {
    const limit = opts.limit === undefined ? '' : `&limit=${opts.limit}`
    return this.request('GET', `/search?q=${encodeURIComponent(query)}${limit}`)
  }

  /** Make the next batch of notes searchable by meaning. Call again until `remaining` is 0. Needs a write token. */
  reindexSearch(): Promise<ReindexResponse> {
    return this.request('POST', '/search/reindex', {})
  }

  // ------------------------------------------------------------ writing

  async create(input: NoteInput): Promise<Note> {
    const now = Date.now()
    const note: Note = {
      id: crypto.randomUUID(),
      title: input.title ?? '',
      body: input.body ?? '',
      color: input.color ?? 'default',
      labels: input.labels ?? [],
      pinned: input.pinned ?? false,
      archived: input.archived ?? false,
      trashedAt: null,
      position: input.position ?? now,
      version: 0,
      createdAt: now,
      updatedAt: now,
      ...(input.reminder !== undefined && input.reminder !== null ? { reminder: input.reminder } : {}),
    }
    validate(note)
    return this.push(note, 0)
  }

  /**
   * Change a note. `change` is a patch, or a function that receives the latest
   * copy and returns a patch. If someone else edits the note at the same moment,
   * the latest copy is fetched and your change is applied again — so a function
   * like `n => ({ body: n.body + '\n- [ ] milk' })` never loses anyone's edit.
   */
  async update(id: string, change: NoteInput | ((note: Note) => NoteInput)): Promise<Note> {
    for (let attempt = 1; ; attempt++) {
      const current = await this.get(id)
      const patch = typeof change === 'function' ? change(current) : change
      const patchClean: Partial<Note> = { ...patch, reminder: patch.reminder === null ? undefined : patch.reminder }
      const next: Note = { ...current, ...definedOnly(patchClean) }
      if (patch.reminder === null) delete next.reminder
      // An imported note shows its original edit date until its content changes here.
      if (contentChanged(current, next)) delete next.importedUpdatedAt
      validate(next)
      try {
        return await this.push(next, current.version)
      } catch (err) {
        if (!(err instanceof NoteFlareError && err.status === 409) || attempt >= MAX_ATTEMPTS) throw err
      }
    }
  }

  /**
   * Save a shared Instagram, Facebook, TikTok or Threads post as a note labelled
   * "Posts". `text` becomes the caption when the page has none. A post that is
   * already saved is returned with `created: false`. Throws NoteFlareError
   * `unsupported_url` (status 400) for any other link.
   */
  async savePost(url: string, text?: string): Promise<Note & { created: boolean }> {
    const body: SavePostBody = { url, ...(text ? { text } : {}) }
    const { created, ...note } = await this.request<SavePostResponse>('POST', '/posts', body)
    return { ...this.remember(note), created }
  }

  /** Add lines to the end of a note's body. */
  append(id: string, text: string): Promise<Note> {
    return this.update(id, (n) => ({ body: n.body.trim() ? `${n.body.replace(/\s+$/, '')}\n${text}` : text }))
  }

  /**
   * Save a whole note you edited, e.g. in an editor, possibly while offline.
   * If the server copy changed since you fetched it, both edits are merged line
   * by line (like `git merge`). Throws ConflictError when the same lines were
   * changed differently; `err.mine` and `err.theirs` hold both versions.
   */
  async save(note: Note): Promise<Note> {
    validate(note)
    let mine = note
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.push(mine, mine.version)
      } catch (err) {
        if (!(err instanceof NoteFlareError && err.status === 409) || attempt >= MAX_ATTEMPTS) throw err
        // The version this edit started from must be looked up before recording
        // theirs, which adds a newer version.
        const base = this.seen.get(note.id)?.get(mine.version)
        const theirs = this.remember((err.body as { current: Note }).current)
        const merged = base ? mergeNotes(side(base), side(mine), side(theirs)) : null
        if (!merged) throw new ConflictError(mine, theirs)
        mine = { ...theirs, ...merged } // now based on theirs; retry on top of it
      }
    }
  }

  /** Move to the trash (also unpins). The server deletes it for good after 30 days. */
  trash(id: string): Promise<Note> {
    return this.setTrashed(id, Date.now())
  }

  restore(id: string): Promise<Note> {
    return this.setTrashed(id, null)
  }

  archive(id: string, archived = true): Promise<Note> {
    return this.update(id, { archived, ...(archived ? { pinned: false } : {}) })
  }

  /** Delete forever. The note must be in the trash first (see `trash`). */
  async deleteForever(id: string): Promise<void> {
    await this.request('DELETE', `/notes/${id}`)
    this.seen.delete(id)
  }

  // ------------------------------------------------------------ attachments

  /**
   * Upload an image. Returns its id and the Markdown that shows it in a note.
   * Needs a deployment with attachment storage (`(await me()).attachments`).
   */
  async uploadAttachment(bytes: Uint8Array, type: string, alt = 'image'): Promise<{ id: string; markdown: string }> {
    if (!(ATTACHMENT_TYPES as readonly string[]).includes(type)) throw new TypeError(`Unsupported image type "${type}"`)
    if (bytes.length > MAX_ATTACHMENT_BYTES) throw new TypeError(`An attachment can be at most ${MAX_ATTACHMENT_BYTES} bytes`)
    const id = crypto.randomUUID()
    await this.requestRaw('PUT', `/blobs/${id}`, bytes as Uint8Array<ArrayBuffer>, type)
    return { id, markdown: `![${alt.replace(/[[\]\n\r]/g, ' ')}](/api/blobs/${id})` }
  }

  /**
   * Upload a file of any type. The server keeps its name and MIME type; the returned Markdown is
   * a link the app shows as a download chip. Needs a deployment with attachment storage.
   */
  async uploadFile(bytes: Uint8Array, name: string, type = 'application/octet-stream'): Promise<{ id: string; markdown: string }> {
    if (bytes.length > MAX_ATTACHMENT_BYTES) throw new TypeError(`An attachment can be at most ${MAX_ATTACHMENT_BYTES} bytes`)
    const id = crypto.randomUUID()
    await this.requestRaw('PUT', `/blobs/${id}`, bytes as Uint8Array<ArrayBuffer>, type, name)
    return { id, markdown: `[${name.replace(/[[\]\n\r]/g, ' ').trim() || 'file'}](/api/blobs/${id})` }
  }

  /** Download an attachment a note refers to as `/api/blobs/<id>`. `type` is an image type or "application/octet-stream". */
  async getAttachment(id: string): Promise<{ bytes: Uint8Array; type: string }> {
    const res = await this.requestRaw('GET', `/blobs/${id}`)
    const type = res.headers.get('Content-Type')?.split(';')[0].trim() ?? ''
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      type: (ATTACHMENT_TYPES as readonly string[]).includes(type) ? type : 'application/octet-stream',
    }
  }

  async deleteAttachment(id: string): Promise<void> {
    await this.requestRaw('DELETE', `/blobs/${id}`)
  }

  // ------------------------------------------------------------ internals

  private async setTrashed(id: string, trashedAt: number | null): Promise<Note> {
    for (let attempt = 1; ; attempt++) {
      const current = await this.get(id)
      try {
        return await this.push({ ...current, trashedAt, pinned: trashedAt ? false : current.pinned }, current.version)
      } catch (err) {
        if (!(err instanceof NoteFlareError && err.status === 409) || attempt >= MAX_ATTEMPTS) throw err
      }
    }
  }

  private async push(note: Note, baseVersion: number): Promise<Note> {
    const body: PutNoteBody = {
      title: note.title,
      body: note.body,
      color: note.color,
      labels: note.labels,
      ...(note.reminder !== undefined ? { reminder: note.reminder } : {}),
      ...(note.importedCreatedAt !== undefined ? { importedCreatedAt: note.importedCreatedAt } : {}),
      ...(note.importedUpdatedAt !== undefined ? { importedUpdatedAt: note.importedUpdatedAt } : {}),
      ...(note.extra && Object.keys(note.extra).length ? { extra: note.extra } : {}),
      pinned: note.pinned,
      archived: note.archived,
      trashedAt: note.trashedAt,
      position: note.position,
      baseVersion,
    }
    return this.remember(await this.request<Note>('PUT', `/notes/${note.id}`, body))
  }

  private remember(note: Note): Note {
    let versions = this.seen.get(note.id)
    if (!versions) this.seen.set(note.id, (versions = new Map()))
    versions.set(note.version, note)
    if (versions.size > VERSIONS_KEPT) versions.delete(Math.min(...versions.keys()))
    return note
  }

  /** Binary request, for attachments. */
  private async requestRaw(method: string, path: string, body?: Uint8Array<ArrayBuffer>, type?: string, fileName?: string): Promise<Response> {
    const res = await this.doFetch(this.base + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.opts.token}`,
        ...(body && type ? { 'Content-Type': type } : {}),
        ...(body && fileName ? { 'X-File-Name': encodeURIComponent(fileName) } : {}),
        ...this.opts.headers,
      },
      body,
      redirect: 'manual',
    })
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new NoteFlareError(res.status, 'access_redirect', 'Cloudflare Access redirected the request to a login page. Allow /api/v1 for API clients (see docs/API.md).')
    }
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      const e = (data ?? {}) as { error?: string; message?: string }
      throw new NoteFlareError(res.status, e.error ?? 'http_error', e.message, data)
    }
    return res
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.doFetch(this.base + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.opts.token}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...this.opts.headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    })
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new NoteFlareError(
        res.status,
        'access_redirect',
        'Cloudflare Access redirected the request to a login page. Allow /api/v1 for API clients (see docs/API.md).',
      )
    }
    if (res.status === 204) return undefined as T
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      const e = (data ?? {}) as { error?: string; message?: string }
      throw new NoteFlareError(res.status, e.error ?? 'http_error', e.message, data)
    }
    return data as T
  }
}

function definedOnly<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>
}

function validate(n: Note) {
  if (typeof n.title !== 'string' || n.title.length > NOTE_LIMITS.title) throw new TypeError(`title must be text of at most ${NOTE_LIMITS.title} characters`)
  if (typeof n.body !== 'string' || n.body.length > NOTE_LIMITS.body) throw new TypeError(`body must be text of at most ${NOTE_LIMITS.body} characters`)
  if (!NOTE_COLORS.includes(n.color)) throw new TypeError(`Unknown color "${n.color}". Use one of: ${NOTE_COLORS.join(', ')}`)
  if (!Array.isArray(n.labels) || n.labels.some((l) => typeof l !== 'string')) throw new TypeError('labels must be strings')
  if (n.reminder !== undefined && (!Number.isInteger(n.reminder) || n.reminder <= 0)) throw new TypeError('reminder must be a timestamp in ms')
}

function side(n: Note): MergeSide {
  return {
    title: n.title,
    body: n.body,
    color: n.color,
    labels: n.labels,
    pinned: n.pinned,
    archived: n.archived,
    trashedAt: n.trashedAt,
    position: n.position,
    reminder: n.reminder,
    importedCreatedAt: n.importedCreatedAt,
    importedUpdatedAt: n.importedUpdatedAt,
    extra: n.extra,
  }
}

function contentChanged(a: Note, b: Note) {
  return (
    a.title !== b.title ||
    a.body !== b.body ||
    a.color !== b.color ||
    a.labels.join('\u0000') !== b.labels.join('\u0000') ||
    a.reminder !== b.reminder
  )
}
