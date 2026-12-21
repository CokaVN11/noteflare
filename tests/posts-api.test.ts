import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { buildPostNote } from '../worker/posts/note'
import { createD1 } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const fixture = (name: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'posts', `${name}.html`), 'utf8')
const html = (body: string) => () => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })

const IG_SHARED = 'https://www.instagram.com/p/Abc123xyz/?igsh=MXx&utm_source=ig_web_copy_link'
const IG_CANONICAL = 'https://www.instagram.com/jane_example/reel/Abc123xyz'
const IG_IMAGE =
  'https://scontent.cdninstagram.com/v/t51.71878-15/111_n.jpg?stp=cmp1_dst-jpg_e35_s640x640_tt6&_nc_cat=108&ccb=7-5&oh=00_AB&oe=65A1B2C3'
const FB_WATCH = 'https://www.facebook.com/watch/?v=123&mibextid=abc'

type Route = () => Response | Promise<Response>

/** The Worker's own metadata fetch goes to the global fetch, so every test stubs it. Unlisted URLs are 404. */
function stubPlatforms(routes: Record<string, Route>) {
  const urls: string[] = []
  vi.stubGlobal('fetch', async (input: string) => {
    urls.push(input)
    return routes[input]?.() ?? new Response('not found', { status: 404 })
  })
  return urls
}

afterEach(() => vi.unstubAllGlobals())

function setup(user = 'me@example.com') {
  const db = createD1()
  const env = (email: string) => ({ DB: db, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: email }) as never
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, e = env(user)) => {
    const res = await worker.fetch(
      new Request(`http://localhost${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      }) as never,
      e,
      { waitUntil: () => {} } as never,
    )
    return { status: res.status, json: (await res.json().catch(() => null)) as any }
  }
  const token = async (scope: 'read' | 'write') => ({
    Authorization: `Bearer ${(await call('POST', '/api/tokens', { name: scope, scope, expiresInDays: null })).json.token}`,
  })
  const notes = () => db.sqlite.prepare('SELECT id, title, body, labels, trashed_at FROM notes').all() as { id: string; title: string; body: string; labels: string; trashed_at: number | null }[]
  return { call, token, notes, env }
}

describe('POST /api/v1/posts', () => {
  it('saves a post as a note in Posts with the caption, image and original link', async () => {
    const { call, token, notes } = setup()
    const fetched = stubPlatforms({ [IG_SHARED]: html(fixture('instagram-reel')) })

    const res = await call('POST', '/api/v1/posts', { url: IG_SHARED }, await token('write'))
    expect(res.status).toBe(201)
    expect(res.json).toMatchObject({
      created: true,
      title: "Sleepy cat & the 'big' nap.",
      labels: ['Posts', 'Instagram'],
      color: 'default',
      pinned: false,
      archived: false,
      trashedAt: null,
      version: 1,
    })
    expect(res.json.body).toBe(
      [
        "Sleepy cat & the 'big' nap.\n\nDay 2: still asleep",
        `![](${IG_IMAGE})`,
        `[Original post](${IG_CANONICAL}) · Jane Example (@jane_example)`,
      ].join('\n\n'),
    )
    expect(fetched).toEqual([IG_SHARED])

    // It is an ordinary note: the notes endpoints return it unchanged.
    expect(notes()).toHaveLength(1)
    const { id, created, ...note } = res.json
    expect((await call('GET', `/api/v1/notes/${id}`, undefined, await token('read'))).json).toEqual({ id, ...note })
    expect((await call('GET', '/api/v1/notes?since=0', undefined, await token('read'))).json.map((n: { id: string }) => n.id)).toEqual([id])
  })

  it('works from the web app session too, on /api/posts', async () => {
    const { call } = setup()
    stubPlatforms({ [IG_SHARED]: html(fixture('instagram-reel')) })
    expect((await call('POST', '/api/posts', { url: IG_SHARED })).status).toBe(201)
  })

  it('uses the shared text as the caption when the page has none, and drops the link from it', async () => {
    const { call, token } = setup()
    stubPlatforms({ [FB_WATCH]: html(fixture('facebook-wall')) }) // a login wall: no caption, no image
    const text = `Best street food in Hanoi\nMust try the bun cha\n${FB_WATCH}`

    const res = await call('POST', '/api/v1/posts', { url: FB_WATCH, text }, await token('write'))
    expect(res.status).toBe(201)
    expect(res.json.title).toBe('Best street food in Hanoi')
    expect(res.json.labels).toEqual(['Posts', 'Facebook'])
    expect(res.json.body).toBe('Best street food in Hanoi\nMust try the bun cha\n\n[Original post](https://www.facebook.com/watch?v=123)')
  })

  it('prefers the fetched caption over the shared text', async () => {
    const { call, token } = setup()
    stubPlatforms({ [IG_SHARED]: html(fixture('instagram-reel')) })
    const res = await call('POST', '/api/v1/posts', { url: IG_SHARED, text: 'my own words' }, await token('write'))
    expect(res.json.body).toContain('Day 2: still asleep')
    expect(res.json.body).not.toContain('my own words')
  })

  it('returns the saved note with 200 when the same post is shared again, however the link is spelled', async () => {
    const { call, token, notes } = setup()
    const other = 'https://instagram.com/p/Abc123xyz/?igsh=ZZZ'
    stubPlatforms({ [IG_SHARED]: html(fixture('instagram-reel')), [other]: html(fixture('instagram-reel')) })
    const headers = await token('write')

    const first = await call('POST', '/api/v1/posts', { url: IG_SHARED }, headers)
    const again = await call('POST', '/api/v1/posts', { url: other }, headers)
    expect(again.status).toBe(200)
    expect(again.json).toEqual({ ...first.json, created: false })
    expect(notes()).toHaveLength(1)
  })

  it('saves again once the earlier copy is in the trash, and never matches another user', async () => {
    const { call, token, notes, env } = setup()
    stubPlatforms({ [IG_SHARED]: html(fixture('instagram-reel')) })
    const headers = await token('write')
    const first = await call('POST', '/api/v1/posts', { url: IG_SHARED }, headers)

    expect((await call('POST', '/api/posts', { url: IG_SHARED }, {}, env('other@example.com'))).status).toBe(201)

    await call('PUT', `/api/v1/notes/${first.json.id}`, { ...first.json, trashedAt: Date.now(), baseVersion: first.json.version }, headers)
    const second = await call('POST', '/api/v1/posts', { url: IG_SHARED }, headers)
    expect(second.status).toBe(201)
    expect(second.json.id).not.toBe(first.json.id)
    expect(notes()).toHaveLength(3)
  })

  it('still saves the link when the page cannot be read, and recognises it on a retry', async () => {
    const { call, token, notes } = setup()
    stubPlatforms({}) // every platform URL answers 404
    const headers = await token('write')

    const res = await call('POST', '/api/v1/posts', { url: '  https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7?xmt=AQ&slof=1\n' }, headers)
    expect(res.status).toBe(201)
    expect(res.json).toMatchObject({ created: true, title: 'www.threads.com', labels: ['Posts', 'Threads'] })
    expect(res.json.body).toBe('[Original post](https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7)')

    vi.stubGlobal('fetch', async () => {
      throw new Error('network down')
    })
    const retry = await call('POST', '/api/v1/posts', { url: 'https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7?slof=2' }, headers)
    expect(retry.status).toBe(200)
    expect(retry.json.id).toBe(res.json.id)
    expect(notes()).toHaveLength(1)
  })

  it('trims a long first line to 80 characters without splitting an emoji', async () => {
    const { call, token } = setup()
    stubPlatforms({ [IG_SHARED]: html(fixture('instagram-reel')) })
    const long = `${'🐱'.repeat(100)}\nsecond line`
    const res = await call('POST', '/api/v1/posts', { url: 'https://www.tiktok.com/@a/video/1', text: long }, await token('write'))
    expect(res.json.title).toBe('🐱'.repeat(79) + '…')
    expect(res.json.labels).toEqual(['Posts', 'TikTok'])
  })

  it('refuses a link outside the allowed platforms before fetching anything', async () => {
    const { call, token, notes } = setup()
    const fetched = stubPlatforms({})
    const headers = await token('write')
    for (const url of [
      'http://www.instagram.com/p/abc',
      'https://evil.example/www.instagram.com/p/abc',
      'https://www.instagram.com.evil.example/p/abc',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/',
      'https://user:pw@www.instagram.com/p/abc',
      'ftp://www.instagram.com/p/abc',
      'not a url',
    ]) {
      const res = await call('POST', '/api/v1/posts', { url }, headers)
      expect(res, url).toMatchObject({ status: 400, json: { error: 'unsupported_url' } })
    }
    for (const body of [{}, { url: 5 }, { url: IG_SHARED, text: 5 }, { url: 'https://www.instagram.com/p/' + 'a'.repeat(2100) }]) {
      expect((await call('POST', '/api/v1/posts', body, headers)).json.error).toBe('bad_request')
    }
    expect(fetched).toEqual([])
    expect(notes()).toEqual([])
  })

  it('needs a write token, and fetches nothing without one', async () => {
    const { call, token, notes } = setup()
    const fetched = stubPlatforms({ [IG_SHARED]: html(fixture('instagram-reel')) })

    const none = await call('POST', '/api/v1/posts', { url: IG_SHARED })
    expect(none.status).toBe(401)
    const wrong = await call('POST', '/api/v1/posts', { url: IG_SHARED }, { Authorization: 'Bearer nf_wrong' })
    expect(wrong.status).toBe(401)
    const read = await call('POST', '/api/v1/posts', { url: IG_SHARED }, await token('read'))
    expect(read).toMatchObject({ status: 403, json: { error: 'forbidden' } })
    expect(fetched).toEqual([])
    expect(notes()).toEqual([])
  })
})

describe('buildPostNote', () => {
  const base = { platform: 'instagram', canonicalUrl: 'https://www.instagram.com/p/a', author: '', caption: '', imageUrl: '', host: 'www.instagram.com' } as const

  it('titles a note by caption, then author, then host', () => {
    expect(buildPostNote({ ...base, caption: 'Hello\nworld', author: 'Jane (@jane)' }).title).toBe('Hello')
    expect(buildPostNote({ ...base, author: 'Jane (@jane)' }).title).toBe('Jane (@jane)')
    expect(buildPostNote(base).title).toBe('www.instagram.com')
    expect(buildPostNote({ ...base, text: 'from the share sheet' })).toMatchObject({ title: 'from the share sheet', body: 'from the share sheet\n\n[Original post](https://www.instagram.com/p/a)' })
  })

  it('keeps a link whose address has parentheses or spaces from ending the Markdown early', () => {
    const note = buildPostNote({ ...base, canonicalUrl: 'https://www.facebook.com/a(b)', imageUrl: 'https://cdn.example/x (1).jpg' })
    expect(note.body).toBe('![](https://cdn.example/x%20%281%29.jpg)\n\n[Original post](https://www.facebook.com/a%28b%29)')
  })
})
