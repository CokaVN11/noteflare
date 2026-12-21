import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { ConflictError, NoteFlareClient } from '../packages/client/src/index'
import { fakeAi } from './helpers/ai'
import { createD1 } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

/** The SDK talking to the real Worker over a real SQLite database and a fake R2 bucket. */
async function setup({ withAi = true } = {}) {
  const objects = new Map<string, { body: ArrayBuffer; contentType?: string }>()
  const bucket = {
    put: async (key: string, body: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) =>
      void objects.set(key, { body, contentType: opts?.httpMetadata?.contentType }),
    get: async (key: string) => {
      const o = objects.get(key)
      return o ? { body: o.body, size: o.body.byteLength, httpMetadata: { contentType: o.contentType } } : null
    },
    delete: async (key: string) => void objects.delete(key),
  }
  const db = createD1()
  const ai = fakeAi()
  const env = { DB: db, ATTACHMENTS: bucket, ...(withAi ? { AI: ai } : {}), ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: 'me@example.com' } as never
  const pending: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) } as never
  /** Waits for the embedding jobs the Worker queued after its responses. */
  const settle = async () => {
    while (pending.length) await Promise.all(pending.splice(0))
  }
  const fetchWorker: typeof fetch = (url, init) => worker.fetch(new Request(url as string, init) as never, env, ctx) as never

  const makeToken = async (scope: 'read' | 'write') => {
    const res = await worker.fetch(
      new Request('http://localhost/api/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: scope, scope, expiresInDays: null }),
      }) as never,
      env,
      ctx,
    )
    return ((await res.json()) as { token: string }).token
  }
  const client = async (scope: 'read' | 'write' = 'write') =>
    new NoteFlareClient({ url: 'http://localhost', token: await makeToken(scope), fetch: fetchWorker })
  return { db, objects, client, fetchWorker, settle }
}

afterEach(() => vi.unstubAllGlobals())

describe('NoteFlareClient', () => {
  it('sends notes as plain fields and reads them back, with no unlock step', async () => {
    const { db, client } = await setup()
    const nf = await client()
    const created = await nf.create({ title: 'From the SDK', body: '- [ ] milk', labels: ['sdk'], color: 'sky', pinned: true })
    expect(created).toMatchObject({ title: 'From the SDK', body: '- [ ] milk', labels: ['sdk'], color: 'sky', pinned: true, version: 1 })
    expect(db.sqlite.prepare('SELECT title, body FROM notes').get()).toMatchObject({ title: 'From the SDK', body: '- [ ] milk' })

    expect((await nf.get(created.id)).body).toBe('- [ ] milk')
    expect((await nf.list()).map((n) => n.title)).toEqual(['From the SDK'])
    expect((await nf.append(created.id, '- [ ] eggs')).body).toBe('- [ ] milk\n- [ ] eggs')

    const { notes, cursor } = await nf.changes(0)
    expect(notes).toHaveLength(1)
    expect((await nf.changes(cursor)).notes).toEqual([])
  })

  it('merges a stale edit with another device, and reports a real conflict', async () => {
    const { client } = await setup()
    const a = await client()
    const b = await client()
    const first = await a.create({ title: 'Groceries', body: 'milk\neggs\nbread' })

    const mine = await a.get(first.id)
    await b.update(first.id, { body: 'milk\neggs\nbread\nrice' })
    const merged = await a.save({ ...mine, body: mine.body.replace('eggs', 'eggs (free range)') })
    expect(merged.body).toBe('milk\neggs (free range)\nbread\nrice')

    const stale = await a.get(first.id)
    await b.update(first.id, { title: 'Saturday' })
    await expect(a.save({ ...stale, title: 'Sunday' })).rejects.toBeInstanceOf(ConflictError)
  })

  it('filters archived and trashed notes, and deletes only from the trash', async () => {
    const { client } = await setup()
    const nf = await client()
    const n = await nf.create({ title: 'Temporary' })
    await nf.archive(n.id)
    expect(await nf.list()).toEqual([])
    expect(await nf.list({ archived: true })).toHaveLength(1)
    expect((await nf.trash(n.id)).trashedAt).toBeTruthy()
    await nf.deleteForever(n.id)
    expect(await nf.ids()).toEqual([])
  })

  it('refuses bad input before sending it, a read token cannot write, and a wrong token is refused', async () => {
    const { client, fetchWorker } = await setup()
    const nf = await client()
    await expect(nf.create({ color: 'neon' as never })).rejects.toBeInstanceOf(TypeError)
    await expect(nf.create({ body: 'x'.repeat(400_001) })).rejects.toBeInstanceOf(TypeError)
    await expect((await client('read')).create({ title: 'nope' })).rejects.toMatchObject({ status: 403 })
    const stranger = new NoteFlareClient({ url: 'http://localhost', token: 'nf_wrong', fetch: fetchWorker })
    await expect(stranger.me()).rejects.toMatchObject({ name: 'NoteFlareError', status: 401 })
  })

  it('uploads an image as plain bytes with its type, and downloads it again', async () => {
    const { objects, client } = await setup()
    const nf = await client()
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    const { id, markdown } = await nf.uploadAttachment(png, 'image/png', 'a dot')
    expect(markdown).toBe(`![a dot](/api/blobs/${id})`)
    expect(objects.get(`me@example.com/${id}`)).toMatchObject({ contentType: 'image/png' })
    expect([...new Uint8Array(objects.get(`me@example.com/${id}`)!.body)]).toEqual([...png])

    const back = await nf.getAttachment(id)
    expect(back.type).toBe('image/png')
    expect([...back.bytes]).toEqual([...png])

    await expect(nf.uploadAttachment(png, 'image/svg+xml')).rejects.toBeInstanceOf(TypeError)
    await nf.deleteAttachment(id)
    await expect(nf.getAttachment(id)).rejects.toMatchObject({ status: 404 })
  })

  it('saves a shared post as a note, returns the same note the second time, and refuses other links', async () => {
    const { db, client } = await setup()
    const nf = await client()
    const page = '<html><head><meta property="og:title" content="Sam Sample (&#064;sam.sample) on Threads" /><meta property="og:description" content="Shipping a notes app today." /></head></html>'
    const url = 'https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7?xmt=AQ'
    const seen: string[] = []
    vi.stubGlobal('fetch', async (u: string) => (seen.push(u), new Response(page, { headers: { 'content-type': 'text/html' } })))

    const saved = await nf.savePost(url)
    expect(saved).toMatchObject({ created: true, title: 'Shipping a notes app today.', labels: ['Posts', 'Threads'], version: 1 })
    expect(saved.body).toBe('Shipping a notes app today.\n\n[Original post](https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7) · Sam Sample (@sam.sample)')
    expect((await nf.get(saved.id)).body).toBe(saved.body)

    const again = await nf.savePost(url, 'ignored')
    expect(again).toMatchObject({ created: false, id: saved.id })
    expect(db.sqlite.prepare('SELECT count(*) AS n FROM notes').get()).toMatchObject({ n: 1 })

    seen.length = 0
    await expect(nf.savePost('https://evil.example/post')).rejects.toMatchObject({ status: 400, code: 'unsupported_url' })
    await expect((await client('read')).savePost(url)).rejects.toMatchObject({ status: 403 })
    expect(seen).toEqual([])
  })
})

describe('NoteFlareClient search', () => {
  it('finds notes by meaning, best first, and not the ones in the trash', async () => {
    const { client, settle } = await setup()
    const nf = await client()
    const both = await nf.create({ title: 'Coffee and sleep', body: 'caffeine ruins my sleep' })
    const sleep = await nf.create({ title: 'Ngủ', body: 'mất ngủ, khó ngủ nhiều đêm' })
    await nf.create({ title: 'Puppy', body: 'the dog needs a walk' })
    const gone = await nf.create({ title: 'Coffee beans', body: 'caffeine caffeine sleep' })
    await nf.trash(gone.id)
    await settle()

    const { results, available } = await nf.search('caffeine và giấc ngủ')
    expect(available).toBe(true)
    expect(results.map((r) => r.id)).toEqual([both.id, sleep.id])
    expect(results[0].score).toBeGreaterThan(results[1].score)
    expect((await nf.search('caffeine và giấc ngủ', { limit: 1 })).results).toHaveLength(1)
  })

  it('reindexSearch makes notes written without Workers AI searchable, batch by batch', async () => {
    const { db, client, settle } = await setup()
    const nf = await client()
    db.sqlite
      .prepare("INSERT INTO notes (id, user_id, title, body, labels, created_at, updated_at) VALUES ('11111111-2222-4333-8444-555555555555', 'me@example.com', 'Old coffee note', 'espresso', '[]', 1, 1)")
      .run()
    expect(await nf.reindexSearch()).toEqual({ indexed: 1, remaining: 0, available: true })
    await settle()
    expect((await nf.search('coffee')).results.map((r) => r.id)).toEqual(['11111111-2222-4333-8444-555555555555'])
  })

  it('answers available: false, not an error, on a server without Workers AI', async () => {
    const { client } = await setup({ withAi: false })
    const nf = await client()
    expect(await nf.search('coffee')).toEqual({ results: [], available: false })
    expect(await nf.reindexSearch()).toEqual({ indexed: 0, remaining: 0, available: false })
  })

  it('a read-only token can search but not reindex', async () => {
    const { client } = await setup()
    const nf = await client('read')
    expect((await nf.search('coffee')).available).toBe(true)
    await expect(nf.reindexSearch()).rejects.toMatchObject({ status: 403 })
  })
})
