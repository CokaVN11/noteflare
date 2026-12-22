import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { NOTES_SYNC_QUIET_MS, notifySettledNotes } from '../worker/notesSync'
import { PUSH_CRON } from '../worker/push'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 22)
const configured = { NOTES_SYNC_TOKEN: 'github_pat_SECRET', NOTES_SYNC_REPO: 'me/brain' }

function fakeDb() {
  const sql = new DatabaseSync(':memory:')
  sql.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE notes (id TEXT PRIMARY KEY, archived INTEGER DEFAULT 0, trashed_at INTEGER, updated_at INTEGER)`)
  const prepare = (q: string) => {
    let args: (string | number)[] = []
    const stmt = {
      bind: (...a: (string | number)[]) => ((args = a), stmt),
      first: async () => sql.prepare(q).get(...args) ?? null,
      run: async () => sql.prepare(q).run(...args),
    }
    return stmt
  }
  const save = (id: string, at: number, extra: { archived?: number; trashedAt?: number } = {}) =>
    sql.prepare('INSERT OR REPLACE INTO notes VALUES (?, ?, ?, ?)').run(id, extra.archived ?? 0, extra.trashedAt ?? null, at)
  return { db: { prepare } as never, save }
}

function github(status = 204) {
  const calls: { url: string; init: RequestInit }[] = []
  const state = { status }
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    return url.endsWith('/dispatches') ? new Response(null, { status: state.status }) : Response.json({ default_branch: 'trunk' })
  }) as typeof fetch
  return { calls, state, fetcher, starts: () => calls.filter((c) => c.url.endsWith('/dispatches')) }
}

afterEach(() => vi.unstubAllGlobals())

describe('notes sync', () => {
  it('starts the workflow once per settled note, without note content', async () => {
    const { db, save } = fakeDb()
    const gh = github()
    save('a', T0)
    expect(await notifySettledNotes(db, configured, T0 + 9 * MIN, gh.fetcher)).toBe(false)
    expect(await notifySettledNotes(db, configured, T0 + NOTES_SYNC_QUIET_MS, gh.fetcher)).toBe(true)
    expect(await notifySettledNotes(db, configured, T0 + 15 * MIN, gh.fetcher)).toBe(false)

    expect(gh.starts()).toHaveLength(1)
    const [start] = gh.starts()
    expect(start.url).toBe('https://api.github.com/repos/me/brain/actions/workflows/noteflare.yml/dispatches')
    expect(JSON.parse(String(start.init.body))).toEqual({ ref: 'trunk' })
    expect(new Headers(start.init.headers).get('Authorization')).toBe('Bearer github_pat_SECRET')
  })

  it('does not miss a note still being written while a newer one settles', async () => {
    const { db, save } = fakeDb()
    const gh = github()
    save('long', T0 + 8 * MIN)
    save('short', T0)
    expect(await notifySettledNotes(db, configured, T0 + 10 * MIN, gh.fetcher)).toBe(true)
    save('long', T0 + 12 * MIN)
    expect(await notifySettledNotes(db, configured, T0 + 20 * MIN, gh.fetcher)).toBe(false)
    expect(await notifySettledNotes(db, configured, T0 + 25 * MIN, gh.fetcher)).toBe(true)
  })

  it('tries again after GitHub refuses', async () => {
    const { db, save } = fakeDb()
    const gh = github(503)
    save('a', T0)
    await expect(notifySettledNotes(db, configured, T0 + 10 * MIN, gh.fetcher)).rejects.toThrow('503')
    gh.state.status = 204
    expect(await notifySettledNotes(db, configured, T0 + 15 * MIN, gh.fetcher)).toBe(true)
  })

  it('ignores trashed and archived notes', async () => {
    const { db, save } = fakeDb()
    const gh = github()
    save('a', T0, { archived: 1 })
    save('b', T0, { trashedAt: T0 })
    expect(await notifySettledNotes(db, configured, T0 + 20 * MIN, gh.fetcher)).toBe(false)
  })

  it('contacts nobody unless both settings are valid', async () => {
    const { db, save } = fakeDb()
    const gh = github()
    save('a', T0)
    for (const env of [{}, { NOTES_SYNC_TOKEN: 'x' }, { NOTES_SYNC_REPO: 'me/brain' }, { NOTES_SYNC_TOKEN: 'x', NOTES_SYNC_REPO: '../evil' }]) {
      expect(await notifySettledNotes(db, env, T0 + 20 * MIN, gh.fetcher)).toBe(false)
    }
    expect(gh.calls).toEqual([])
  })

  it('runs from the 5-minute trigger, and a failure there does not fail the cron', async () => {
    const { db, save } = fakeDb()
    save('a', Date.now() - NOTES_SYNC_QUIET_MS - MIN)
    const gh = github(500)
    vi.stubGlobal('fetch', gh.fetcher)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await worker.scheduled!({ cron: PUSH_CRON } as never, { DB: db, ...configured } as never, {} as never)
    expect(gh.starts()).toHaveLength(1)
    expect(log.mock.calls.flat().join(' ')).not.toContain('github_pat_SECRET')
    log.mockRestore()
  })
})
