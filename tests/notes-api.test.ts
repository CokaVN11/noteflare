import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import type { PutNoteBody } from '../shared/types'
import { createD1, migrationFiles, readMigration } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ID = '11111111-2222-4333-8444-555555555555'
const ID2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

const note = (patch: Partial<PutNoteBody> = {}): PutNoteBody => ({
  title: 'Groceries',
  body: '- [ ] milk\n- [ ] eggs',
  color: 'sage',
  labels: ['home', 'weekly'],
  pinned: false,
  archived: false,
  trashedAt: null,
  position: 5,
  baseVersion: 0,
  ...patch,
})

function setup(user = 'me@example.com') {
  const db = createD1()
  // Local requests with DEV_USER_EMAIL stand in for a Cloudflare Access session.
  const env = { DB: db, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user } as never
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, e = env) => {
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
  return { db, env, call }
}

describe('notes are stored as plain text', () => {
  it('writes title, body, color and labels to readable columns and reads them back', async () => {
    const { db, call } = setup()
    const put = await call('PUT', `/api/notes/${ID}`, note())
    expect(put.status).toBe(200)
    expect(put.json).toMatchObject({ id: ID, title: 'Groceries', body: '- [ ] milk\n- [ ] eggs', color: 'sage', labels: ['home', 'weekly'], version: 1 })

    // What the database holds is the text itself.
    expect(db.sqlite.prepare('SELECT title, body, color, labels FROM notes WHERE id = ?').get(ID)).toMatchObject({
      title: 'Groceries',
      body: '- [ ] milk\n- [ ] eggs',
      color: 'sage',
      labels: '["home","weekly"]',
    })

    const list = await call('GET', '/api/notes?since=0')
    expect(list.json).toHaveLength(1)
    expect(list.json[0]).toMatchObject({ id: ID, title: 'Groceries', labels: ['home', 'weekly'] })
    expect((await call('GET', `/api/notes/${ID}`)).json.body).toBe('- [ ] milk\n- [ ] eggs')
  })

  it('updates with the right base version and answers a stale edit with the current note', async () => {
    const { call } = setup()
    await call('PUT', `/api/notes/${ID}`, note())
    const edit = await call('PUT', `/api/notes/${ID}`, note({ body: 'v2', baseVersion: 1 }))
    expect(edit.json).toMatchObject({ body: 'v2', version: 2 })

    const stale = await call('PUT', `/api/notes/${ID}`, note({ body: 'from an old copy', baseVersion: 1 }))
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ body: 'v2', version: 2, labels: ['home', 'weekly'] })
  })

  it('creates a batch and skips ids that exist', async () => {
    const { call } = setup()
    await call('PUT', `/api/notes/${ID}`, note())
    const { baseVersion: _, ...item } = note({ title: 'Imported' })
    const res = await call('POST', '/api/notes/batch', { notes: [{ id: ID, ...item }, { id: ID2, ...item }] })
    expect(res.json.created.map((c: { id: string }) => c.id)).toEqual([ID2])
    expect(res.json.skipped).toEqual([ID])
    expect((await call('GET', `/api/notes/${ID2}`)).json.title).toBe('Imported')
  })

  it('keeps each user to their own notes', async () => {
    const { db, call } = setup()
    await call('PUT', `/api/notes/${ID}`, note())
    const other = { DB: db, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: 'other@example.com' } as never
    expect((await call('GET', `/api/notes/${ID}`, undefined, {}, other)).status).toBe(404)
    expect((await call('GET', '/api/notes?since=0', undefined, {}, other)).json).toEqual([])
  })

  it('rejects notes the app could not have written', async () => {
    const { call } = setup()
    const bad: Record<string, unknown>[] = [
      { color: 'neon' },
      { title: 5 },
      { body: 'x'.repeat(400_001) },
      { labels: 'home' },
      { labels: [1] },
      { labels: Array.from({ length: 101 }, (_, i) => `l${i}`) },
      { ciphertext: 'AAAA', iv: 'AAAA', title: undefined }, // the old encrypted shape
    ]
    for (const patch of bad) expect((await call('PUT', `/api/notes/${ID}`, { ...note(), ...patch })).status).toBe(400)
    expect((await call('PUT', `/api/notes/${ID}`, note({ body: 'x'.repeat(400_000) }))).status).toBe(200)
  })

  it('has no vault any more', async () => {
    const { call } = setup()
    expect((await call('GET', '/api/vault')).status).toBe(404)
    expect((await call('PUT', '/api/vault', {})).status).toBe(404)
    const me = await call('GET', '/api/me')
    expect(me.json).toEqual({ email: 'me@example.com', auth: 'session', scope: 'write', attachments: false })
  })

  it('lets an API token read and write plain notes, and a read token only read', async () => {
    const { call } = setup()
    const make = async (scope: string) =>
      (await call('POST', '/api/tokens', { name: scope, scope, expiresInDays: null })).json.token as string
    const writer = { Authorization: `Bearer ${await make('write')}` }
    const reader = { Authorization: `Bearer ${await make('read')}` }

    expect((await call('PUT', `/api/v1/notes/${ID}`, note({ title: 'Via token' }), writer)).status).toBe(200)
    expect((await call('GET', `/api/v1/notes/${ID}`, undefined, reader)).json.title).toBe('Via token')
    expect((await call('PUT', `/api/v1/notes/${ID}`, note({ baseVersion: 1 }), reader)).status).toBe(403)
  })
})

describe('migration 0007', () => {
  it('replaces the encrypted tables, keeps tokens, settings and push subscriptions, and empties the old reminders', () => {
    const files = migrationFiles()
    expect(files).toEqual([
      '0001_init.sql',
      '0002_api_tokens.sql',
      '0003_settings.sql',
      '0004_passkeys.sql',
      '0005_shares.sql',
      '0006_push.sql',
      '0007_plaintext_notes.sql',
      '0008_note_embeddings.sql',
    ])

    // A database of the encrypted app (upstream 0.17.0, migrations up to 0006) with data in every table.
    const old = createD1('0006_push.sql')
    old.sqlite.exec(`
      INSERT INTO vaults VALUES ('me@example.com', '{}', 'AAAA', 'BBBB', 1, 1, 1);
      INSERT INTO notes (id, user_id, ciphertext, iv, created_at, updated_at) VALUES ('${ID}', 'me@example.com', 'Y2lwaGVy', 'aXY=', 1, 1);
      INSERT INTO api_tokens (id, user_id, name, prefix, hash, scope, created_at) VALUES ('t', 'me@example.com', 'cli', 'nf_x', 'h', 'read', 1);
      INSERT INTO passkeys VALUES ('me@example.com', 'pk', 'Laptop', 'salt', 'wrapped', 1);
      INSERT INTO shares VALUES ('s', 'me@example.com', '${ID}', 'ct', 'iv', NULL, 1);
      INSERT INTO push_subscriptions VALUES ('sub', 'me@example.com', 'https://push.example/x', 'k', 'a', 1);
      INSERT INTO reminders VALUES ('sub', 'me@example.com', '${ID}', 5);
    `)
    const settings = old.sqlite.prepare('SELECT count(*) AS n FROM settings').get()
    old.sqlite.exec(readMigration('0007_plaintext_notes.sql'))
    old.sqlite.exec(readMigration('0008_note_embeddings.sql'))

    const tables = old.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => (r as { name: string }).name)
    for (const gone of ['vaults', 'passkeys', 'shares']) expect(tables).not.toContain(gone)
    expect(tables).toEqual(expect.arrayContaining(['notes', 'api_tokens', 'settings', 'push_subscriptions', 'reminders', 'note_embeddings']))
    const count = (table: string) => (old.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    expect(count('notes')).toBe(0)
    expect(count('api_tokens')).toBe(1)
    expect(count('push_subscriptions')).toBe(1)
    expect(count('reminders')).toBe(0)
    expect(old.sqlite.prepare('SELECT count(*) AS n FROM settings').get()).toEqual(settings)
    const columns = old.sqlite.prepare('PRAGMA table_info(notes)').all().map((c) => (c as { name: string }).name)
    expect(columns).toEqual(expect.arrayContaining(['title', 'body', 'color', 'labels', 'reminder', 'imported_created_at', 'imported_updated_at', 'extra']))
    expect(columns).not.toContain('ciphertext')
  })

  it('can run again without error on a database that already has the embeddings table', () => {
    const db = createD1()
    expect(() => db.sqlite.exec(readMigration('0008_note_embeddings.sql'))).not.toThrow()
  })
})

describe('everything a note holds survives the round trip', () => {
  it('stores and returns a reminder, the original import dates and fields from a newer app, and clears them on the next save', async () => {
    const { call } = setup()
    const extra = { future: { kind: 'checklist', items: [1, 2] } }
    const full = note({ reminder: 1_900_000_000_000, importedCreatedAt: 1_500_000_000_000, importedUpdatedAt: 1_600_000_000_000, extra })
    const put = await call('PUT', `/api/notes/${ID}`, full)
    expect(put.status).toBe(200)
    const got = await call('GET', `/api/notes/${ID}`)
    expect(got.json).toMatchObject({ reminder: 1_900_000_000_000, importedCreatedAt: 1_500_000_000_000, importedUpdatedAt: 1_600_000_000_000, extra })
    const listed = (await call('GET', '/api/notes?since=0')).json as { id: string; extra?: unknown }[]
    expect(listed.find((n) => n.id === ID)?.extra).toEqual(extra)

    // A save that leaves them out clears them: the Worker stores what the client sends, no more.
    const cleared = await call('PUT', `/api/notes/${ID}`, note({ baseVersion: 1 }))
    expect(cleared.status).toBe(200)
    expect(cleared.json).not.toHaveProperty('reminder')
    expect(cleared.json).not.toHaveProperty('importedUpdatedAt')
    expect(cleared.json).not.toHaveProperty('extra')

    // The batch route stores them too.
    const batch = await call('POST', '/api/notes/batch', { notes: [{ ...note({ reminder: 1_950_000_000_000, extra }), id: ID2 }] })
    expect(batch.status).toBe(200)
    expect((await call('GET', `/api/notes/${ID2}`)).json).toMatchObject({ reminder: 1_950_000_000_000, extra })
  })
})
