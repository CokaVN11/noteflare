import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { EMBED_MODEL, INDEX_BATCH, MIN_SCORE, embedText, indexNotes } from '../worker/search'
import { decode } from '../worker/search/vector'
import type { PutNoteBody } from '../shared/types'
import { fakeAi } from './helpers/ai'
import { createD1 } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const note = (patch: Partial<PutNoteBody> = {}): PutNoteBody => ({
  title: '',
  body: '',
  color: 'default',
  labels: [],
  pinned: false,
  archived: false,
  trashedAt: null,
  position: 1,
  baseVersion: 0,
  ...patch,
})

interface Embedding {
  note_id: string
  vec: Uint8Array
  model: string
  content_hash: string
  updated_at: number
}

/** The Worker on a real SQLite database with a fake Workers AI. Every call waits for the work it queued with waitUntil. */
function setup({ withAi = true } = {}) {
  const db = createD1()
  const ai = fakeAi()
  const pending: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) } as never
  const settle = async () => {
    while (pending.length) await Promise.all(pending.splice(0))
  }
  const asUser = (user: string) => {
    const env = { DB: db, ...(withAi ? { AI: ai } : {}), ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user } as never
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await worker.fetch(
        new Request(`http://localhost${path}`, {
          method,
          body: body === undefined ? undefined : JSON.stringify(body),
          headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
        }) as never,
        env,
        ctx,
      )
      await settle()
      return { status: res.status, json: (await res.json().catch(() => null)) as any }
    }
    return { env, call, put: (n: number, patch: Partial<PutNoteBody>) => call('PUT', `/api/notes/${id(n)}`, note(patch)) }
  }
  const embeddings = (user = 'me@example.com') =>
    db.sqlite.prepare('SELECT note_id, vec, model, content_hash, updated_at FROM note_embeddings WHERE user_id = ? ORDER BY note_id').all(user) as unknown as Embedding[]
  const search = async (q: string, user = 'me@example.com') => (await asUser(user).call('GET', `/api/search?q=${encodeURIComponent(q)}`)).json
  return { db, ai, pending, settle, embeddings, search, ...asUser('me@example.com'), asUser }
}

afterEach(() => vi.unstubAllGlobals())

describe('migration 0004', () => {
  it('adds note_embeddings keyed by user and note', () => {
    const { db } = setup()
    const columns = db.sqlite.prepare('PRAGMA table_info(note_embeddings)').all() as { name: string; pk: number }[]
    expect(columns.map((c) => c.name)).toEqual(['user_id', 'note_id', 'vec', 'model', 'content_hash', 'updated_at'])
    expect(columns.filter((c) => c.pk).map((c) => c.name)).toEqual(['user_id', 'note_id'])
  })
})

describe('what is embedded', () => {
  it('is the title and body, without image markup, cut to a fixed size', () => {
    expect(embedText('Trip', 'See ![map](/api/blobs/x) and\n\n\n\nbook  a hotel')).toBe('Trip\nSee and\n\nbook a hotel')
    expect(embedText('', '  ')).toBe('')
    expect([...embedText('t', 'x'.repeat(10_000))].length).toBe(4000)
  })
})

describe('indexing after a write', () => {
  it('embeds a created note once the response is sent', async () => {
    const { put, ai, embeddings } = setup()
    const res = await put(1, { title: 'Coffee', body: 'espresso in the morning' })
    expect(res.status).toBe(200)
    expect(ai.calls).toEqual([['Coffee\nespresso in the morning']])
    const [row] = embeddings()
    expect(row).toMatchObject({ note_id: id(1), model: EMBED_MODEL, updated_at: res.json.updatedAt })
    expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/)
    const vec = decode(row.vec)
    expect(vec.length).toBe(10)
    expect(vec.reduce((s, x) => s + x * x, 0)).toBeCloseTo(1, 5) // L2-normalized
  })

  it('embeds again when the text changes', async () => {
    const { put, ai, embeddings } = setup()
    const first = await put(1, { title: 'Coffee', body: 'espresso' })
    const before = embeddings()[0]
    const second = await put(1, { title: 'Coffee', body: 'sleep and more sleep', baseVersion: 1 })
    expect(second.status).toBe(200)
    expect(ai.calls).toHaveLength(2)
    const after = embeddings()[0]
    expect(after.content_hash).not.toBe(before.content_hash)
    expect(after.updated_at).toBe(second.json.updatedAt)
    expect(after.updated_at).toBeGreaterThanOrEqual(first.json.updatedAt)
    expect(decode(after.vec)).not.toEqual(decode(before.vec))
  })

  it('does not embed again when only a flag changes, and moves the stored version up', async () => {
    const { put, ai, embeddings, db } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    db.sqlite.prepare('UPDATE note_embeddings SET updated_at = 1').run() // as if the vector belonged to an older version
    const [before] = embeddings()
    const pinned = await put(1, { title: 'Coffee', body: 'espresso', pinned: true, baseVersion: 1 })
    expect(pinned.json).toMatchObject({ version: 2, pinned: true })
    expect(ai.calls).toHaveLength(1)
    const [after] = embeddings()
    expect(after.vec).toEqual(before.vec)
    expect(after.content_hash).toBe(before.content_hash)
    expect(after.updated_at).toBe(pinned.json.updatedAt)
  })

  it('removes the vector when the note goes to the trash, and makes it again on restore', async () => {
    const { put, ai, embeddings, search } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    expect(embeddings()).toHaveLength(1)
    await put(1, { title: 'Coffee', body: 'espresso', trashedAt: Date.now(), baseVersion: 1 })
    expect(embeddings()).toHaveLength(0)
    expect((await search('espresso')).results).toEqual([])
    await put(1, { title: 'Coffee', body: 'espresso', trashedAt: null, baseVersion: 2 })
    expect(embeddings()).toHaveLength(1)
    expect((await search('espresso')).results.map((r: { id: string }) => r.id)).toEqual([id(1)])
    expect(ai.calls.filter((c) => c.length === 1 && c[0].startsWith('Coffee'))).toHaveLength(2) // created, restored
  })

  it('removes the vector when a trashed note is deleted forever', async () => {
    const { put, call, embeddings, db } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    await put(1, { title: 'Coffee', body: 'espresso', trashedAt: Date.now(), baseVersion: 1 })
    // A job that was still running when the note went to the trash can leave a vector behind.
    db.sqlite.prepare("INSERT INTO note_embeddings VALUES ('me@example.com', ?, X'00', 'm', 'h', 1)").run(id(1))
    expect(embeddings()).toHaveLength(1)
    expect((await call('DELETE', `/api/notes/${id(1)}`)).status).toBe(204)
    expect(embeddings()).toHaveLength(0)
  })

  it('keeps the vector of a note that was not deleted because it is not in the trash', async () => {
    const { put, call, embeddings } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    expect((await call('DELETE', `/api/notes/${id(1)}`)).status).toBe(404)
    expect(embeddings()).toHaveLength(1)
  })

  it('marks a note with nothing to embed with an empty vector, without calling the model', async () => {
    const { put, ai, embeddings, call } = setup()
    await put(1, { title: '', body: '![](/api/blobs/x)' })
    expect(ai.calls).toEqual([])
    expect(decode(embeddings()[0].vec).length).toBe(0)
    expect((await call('POST', '/api/search/reindex', {})).json).toMatchObject({ indexed: 0, remaining: 0 })
  })

  it('leaves a batch import to searches and reindex, which embed it without the trashed notes', async () => {
    const { call, ai, embeddings } = setup()
    const { baseVersion: _v, ...item } = note()
    const res = await call('POST', '/api/notes/batch', {
      notes: [
        { ...item, id: id(1), title: 'Coffee', body: 'espresso' },
        { ...item, id: id(2), title: 'Dogs', body: 'a puppy' },
        { ...item, id: id(3), title: 'Old', body: 'tax invoice', trashedAt: 5 },
      ],
    })
    expect(res.json.created).toHaveLength(3)
    expect(embeddings()).toEqual([]) // the import itself calls neither Workers AI nor D1 beyond its inserts
    expect(ai.calls).toEqual([])
    expect((await call('POST', '/api/search/reindex', {})).json).toEqual({ indexed: 2, remaining: 0, available: true })
    expect(embeddings().map((e) => e.note_id)).toEqual([id(1), id(2)])
    expect(ai.calls).toHaveLength(1)
  })

  it('embeds a saved post that is new, and not one that was already saved', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html><head><title>Facebook</title></head></html>', { headers: { 'content-type': 'text/html' } }))
    const { call, ai, embeddings } = setup()
    const link = 'https://www.facebook.com/reel/1462737531346417/'
    expect((await call('POST', '/api/posts', { url: link, text: 'Best bun cha in Hanoi' })).status).toBe(201)
    expect(embeddings()).toHaveLength(1)
    expect(ai.calls[0][0]).toContain('Best bun cha in Hanoi')
    expect((await call('POST', '/api/posts', { url: link })).status).toBe(200)
    expect(ai.calls).toHaveLength(1)
  })

  it('does not let a slow job overwrite the vector of a newer edit', async () => {
    const { put, ai, embeddings, db, env } = setup()
    const base = (await put(1, { title: 'Coffee', body: 'espresso' })).json.updatedAt
    const update = db.sqlite.prepare("UPDATE notes SET title = '', body = ?, updated_at = ? WHERE id = ?")
    update.run('sleep', base + 1_000, id(1))
    let release!: () => void
    ai.gate = new Promise((done) => (release = done))
    const slow = indexNotes(env as never as Parameters<typeof indexNotes>[0], 'me@example.com', [id(1)]) // reads the note as "sleep", waits at the model
    await vi.waitFor(() => expect(ai.calls).toHaveLength(2))
    update.run('dog', base + 2_000, id(1))
    ai.gate = null
    await indexNotes(env as never as Parameters<typeof indexNotes>[0], 'me@example.com', [id(1)]) // the newer edit is done first
    release()
    await slow
    const [row] = embeddings()
    expect(row.updated_at).toBe(base + 2_000)
    expect(decode(row.vec)[2]).toBeGreaterThan(0.9) // the "dog" axis, not "sleep"
  })

  it('never fails the write when Workers AI is down, and the next search catches the note up', async () => {
    const { put, ai, embeddings, search, pending } = setup()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    ai.failWith = new Error('AI is down')
    expect((await put(1, { title: 'Coffee', body: 'caffeine' })).status).toBe(200)
    expect(embeddings()).toHaveLength(0)
    expect(errors).toHaveBeenCalled()
    ai.failWith = null
    expect(await search('caffeine')).toEqual({ results: [], available: true }) // nothing is indexed yet
    expect(pending).toHaveLength(0)
    expect((await search('caffeine')).results.map((r: { id: string }) => r.id)).toEqual([id(1)])
    errors.mockRestore()
  })
})

describe('GET /search', () => {
  it('ranks notes by meaning across English and Vietnamese, and leaves out unrelated ones', async () => {
    const { put, search } = setup()
    await put(1, { title: 'Coffee and sleep', body: 'caffeine ruins my sleep' })
    await put(2, { title: 'Ngủ', body: 'mất ngủ, khó ngủ nhiều đêm' })
    await put(3, { title: 'Puppy', body: 'the dog needs a walk' })
    await put(4, { title: 'Thuế', body: 'tax invoice due friday' })

    const res = await search('caffeine và giấc ngủ')
    expect(res.available).toBe(true)
    expect(res.results.map((r: { id: string }) => r.id)).toEqual([id(1), id(2)])
    const scores = res.results.map((r: { score: number }) => r.score)
    expect(scores[0]).toBeGreaterThan(scores[1])
    expect(scores.every((s: number) => s >= MIN_SCORE && s <= 1)).toBe(true)
  })

  it('returns nothing when no note is close enough', async () => {
    const { put, search } = setup()
    await put(1, { title: 'Puppy', body: 'the dog needs a walk' })
    expect(await search('coffee')).toEqual({ results: [], available: true })
  })

  it('applies the limit', async () => {
    const { put, call } = setup()
    for (let n = 1; n <= 4; n++) await put(n, { title: `Coffee ${n}`, body: 'espresso' })
    expect((await call('GET', '/api/search?q=coffee&limit=2')).json.results).toHaveLength(2)
    expect((await call('GET', '/api/search?q=coffee&limit=0')).status).toBe(400)
  })

  it('searches only the signed-in user’s notes', async () => {
    const { put, asUser, search, embeddings } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    const you = asUser('you@example.com')
    await you.put(2, { title: 'Coffee', body: 'my own espresso' })
    expect((await search('coffee')).results.map((r: { id: string }) => r.id)).toEqual([id(1)])
    expect((await search('coffee', 'you@example.com')).results.map((r: { id: string }) => r.id)).toEqual([id(2)])
    expect(embeddings('me@example.com')).toHaveLength(1)
    expect(embeddings('you@example.com')).toHaveLength(1)
  })

  it('does not return a trashed note even if its vector is still stored', async () => {
    const { put, search, db } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    db.sqlite.prepare('UPDATE notes SET trashed_at = 5').run() // trashed behind the API's back
    expect((await search('coffee')).results).toEqual([])
  })

  it('ignores a vector made by another model', async () => {
    const { put, search, db } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    db.sqlite.prepare("UPDATE note_embeddings SET model = 'old-model'").run()
    expect((await search('coffee')).results).toEqual([])
    expect((await search('coffee')).results.map((r: { id: string }) => r.id)).toEqual([id(1)]) // the first search re-embedded it
  })

  it('answers available: false with status 200 when there is no AI binding', async () => {
    const { call, put } = setup({ withAi: false })
    await put(1, { title: 'Coffee', body: 'espresso' })
    expect(await call('GET', '/api/search?q=coffee')).toEqual({ status: 200, json: { results: [], available: false } })
  })

  it('answers available: false with status 200 when Workers AI throws', async () => {
    const { put, ai, call } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    ai.failWith = new Error('AI is down')
    expect(await call('GET', '/api/search?q=coffee')).toEqual({ status: 200, json: { results: [], available: false } })
    ai.failWith = null
    errors.mockRestore()
  })

  it('answers available: false when the model returns something that is not embeddings', async () => {
    const { call, ai } = setup()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    ai.run = (async () => ({ shape: [0], data: [] })) as never
    expect((await call('GET', '/api/search?q=coffee')).json).toEqual({ results: [], available: false })
    errors.mockRestore()
  })

  it('refuses a missing or oversized query', async () => {
    const { call } = setup()
    expect((await call('GET', '/api/search')).status).toBe(400)
    expect((await call('GET', '/api/search?q=%20%20')).status).toBe(400)
    expect((await call('GET', `/api/search?q=${'x'.repeat(501)}`)).status).toBe(400)
  })

  it('works on the token API too, for a read-only token', async () => {
    const { put, call } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    const made = await call('POST', '/api/tokens', { name: 'ro', scope: 'read', expiresInDays: null })
    const headers = { Authorization: `Bearer ${made.json.token}` }
    const res = await call('GET', '/api/v1/search?q=coffee', undefined, headers)
    expect(res.json.results.map((r: { id: string }) => r.id)).toEqual([id(1)])
    expect((await call('POST', '/api/v1/search/reindex', {}, headers)).status).toBe(403)
  })
})

describe('catching up on notes that have no vector', () => {
  /** Notes written before search existed: rows in `notes` and nothing else. */
  const seed = (db: ReturnType<typeof setup>['db'], count: number) => {
    const insert = db.sqlite.prepare(
      "INSERT INTO notes (id, user_id, title, body, labels, created_at, updated_at) VALUES (?, 'me@example.com', ?, 'espresso', '[]', ?, ?)",
    )
    for (let n = 1; n <= count; n++) insert.run(id(n), `Coffee ${n}`, n, n)
  }

  it('a search embeds a few of them, newest first, without waiting for them', async () => {
    const { db, embeddings, search } = setup()
    seed(db, INDEX_BATCH + 2)
    expect((await search('coffee')).results).toEqual([]) // answered before anything was indexed
    expect(embeddings().map((e) => e.note_id)).toEqual(Array.from({ length: INDEX_BATCH }, (_, i) => id(INDEX_BATCH + 2 - i)).sort())
    expect((await search('coffee')).results).toHaveLength(INDEX_BATCH) // the first batch is findable now
  })

  it('reindex embeds the rest in batches and reports what remains', async () => {
    const { db, call, embeddings } = setup()
    seed(db, 25)
    expect((await call('POST', '/api/search/reindex', {})).json).toEqual({ indexed: 20, remaining: 5, available: true })
    expect((await call('POST', '/api/search/reindex', {})).json).toEqual({ indexed: 5, remaining: 0, available: true })
    expect(embeddings()).toHaveLength(25)
    expect((await call('POST', '/api/search/reindex', {})).json).toEqual({ indexed: 0, remaining: 0, available: true })
  })

  it('reindex is a no-op that says so without the AI binding, and says so when Workers AI fails', async () => {
    const off = setup({ withAi: false })
    seed(off.db, 2)
    expect((await off.call('POST', '/api/search/reindex', {})).json).toEqual({ indexed: 0, remaining: 0, available: false })

    const on = setup()
    seed(on.db, 2)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    on.ai.failWith = new Error('AI is down')
    expect(await on.call('POST', '/api/search/reindex', {})).toEqual({ status: 200, json: { indexed: 0, remaining: 0, available: false } })
    errors.mockRestore()
  })

  it('the daily cleanup removes vectors whose note is gone', async () => {
    const { put, db, embeddings } = setup()
    await put(1, { title: 'Coffee', body: 'espresso' })
    db.sqlite.prepare('DELETE FROM notes').run()
    expect(embeddings()).toHaveLength(1)
    await worker.scheduled!({} as never, { DB: db } as never, {} as never)
    expect(embeddings()).toHaveLength(0)
  })
})

describe('OpenAPI', () => {
  it('describes both search routes and their response shape', async () => {
    const { call } = setup()
    const spec = (await call('GET', '/api/v1/openapi.json')).json
    expect(Object.keys(spec.paths['/search'])).toEqual(['get'])
    expect(Object.keys(spec.paths['/search/reindex'])).toEqual(['post'])
    expect(spec.components.schemas.SearchResponse.required).toEqual(['results', 'available'])
  })
})
