import { execFile, execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { fakeAi } from './helpers/ai'
import { createD1 } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ROOT = join(import.meta.dirname, '..')
const run = promisify(execFile)

let server: Server
let url: string
let token: string
let db: ReturnType<typeof createD1>
const jobs: Promise<unknown>[] = []

beforeAll(async () => {
  // The CLI imports the built SDK; CI runs the tests before `build:client`.
  execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', join(ROOT, 'packages/client/tsconfig.json')], { stdio: 'pipe' })

  db = createD1()
  const env = { DB: db, AI: fakeAi(), ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: 'me@example.com' } as never
  // The Worker's own embedding jobs run on a real SQLite database, so they finish before the next request needs them.
  const ctx = { waitUntil: (p: Promise<unknown>) => void jobs.push(p) } as never
  // The real CLI process talks over HTTP to the real Worker code on a real SQLite database.
  server = createServer(async (req, res) => {
    const body = await new Promise<Buffer>((done) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c)).on('end', () => done(Buffer.concat(chunks)))
    })
    const out = await worker.fetch(
      new Request(`http://localhost${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: body.length ? body : undefined,
      }) as never,
      env,
      ctx,
    )
    res.writeHead(out.status, Object.fromEntries(out.headers))
    res.end(Buffer.from(await out.arrayBuffer()))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const made = await worker.fetch(
    new Request('http://localhost/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'cli', scope: 'write', expiresInDays: null }),
    }) as never,
    env,
    ctx,
  )
  token = ((await made.json()) as { token: string }).token
})

afterAll(() => server?.close())
afterEach(() => vi.unstubAllGlobals())

const noteflare = (...args: string[]) =>
  run('node', [join(ROOT, 'packages/cli/bin/noteflare.mjs'), ...args], { env: { ...process.env, NOTEFLARE_URL: url, NOTEFLARE_TOKEN: token } })

describe('noteflare post', () => {
  it('saves a post, says so when it was already saved, and takes --text as the caption', async () => {
    // The Worker fetches the platform page itself; the page is a login wall, so only --text can supply a caption.
    vi.stubGlobal('fetch', async () => new Response('<html><head><title>Facebook</title></head></html>', { headers: { 'content-type': 'text/html' } }))
    const link = 'https://www.facebook.com/reel/1462737531346417/?mibextid=x'

    const first = await noteflare('post', link, '--text', 'Best bun cha in Hanoi')
    expect(first.stdout).toMatch(/^Saved [0-9a-f]{8} "Best bun cha in Hanoi" in Posts \/ Facebook\n$/)
    const body = (db.sqlite.prepare('SELECT body FROM notes').get() as { body: string }).body
    expect(body).toBe('Best bun cha in Hanoi\n\n[Original post](https://www.facebook.com/reel/1462737531346417)')

    const again = await noteflare('post', 'https://www.facebook.com/reel/1462737531346417/')
    expect(again.stdout).toMatch(/^Already saved [0-9a-f]{8} "Best bun cha in Hanoi"/)
  })

  it('exits with the server message for a link that is not a supported post, and with usage without a link', async () => {
    await expect(noteflare('post', 'https://example.com/x')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Instagram, Facebook, TikTok or Threads') })
    await expect(noteflare('post')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Usage: noteflare post <url>') })
  })
})

describe('noteflare search', () => {
  it('lists the notes closest in meaning, with a score, and reindexes older notes', async () => {
    db.sqlite.exec(
      "INSERT INTO notes (id, user_id, title, body, labels, created_at, updated_at) VALUES ('aaaaaaaa-bbbb-4ccc-8ddd-000000000001', 'me@example.com', 'Coffee and sleep', 'caffeine ruins my sleep', '[]', 1, 1)",
    )
    const done = await noteflare('reindex')
    expect(done.stdout).toBe('Indexed 1, 0 left\n')
    await Promise.all(jobs.splice(0))

    const hit = await noteflare('search', 'caffeine', 'và', 'giấc', 'ngủ')
    expect(hit.stdout).toMatch(/^aaaaaaaa 0\.\d\d  Coffee and sleep\n$/)
    expect((await noteflare('search', 'tax invoice')).stdout).toBe('No notes match.\n')
    await expect(noteflare('search')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Usage: noteflare search') })
  })
})
