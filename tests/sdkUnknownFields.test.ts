import { describe, expect, it } from 'vitest'
import { NoteFlareClient } from '../packages/client/src/client'
import type { NoteRecord, PutNoteBody } from '../shared/types'

const ID = '3f2b8c1e-1234-4abc-9def-0123456789ab'
const extra = { future: { kind: 'checklist', items: [1, 2] } }

/** A NoteFlare API with one account, enough for get / update / save. */
function setup() {
  const rows = new Map<string, NoteRecord>()
  let clock = 1
  const put = (id: string, b: PutNoteBody) => {
    const cur = rows.get(id)
    if ((cur?.version ?? 0) !== b.baseVersion) return Response.json({ error: 'conflict', current: cur }, { status: 409 })
    const { baseVersion: _b, ...fields } = b
    // Like the Worker, a PUT stores exactly what it is sent.
    const row = { id, ...fields, version: (cur?.version ?? 0) + 1, createdAt: cur?.createdAt ?? clock, updatedAt: ++clock }
    rows.set(id, row)
    return Response.json(row)
  }
  const fetch = (async (url: string, init: RequestInit) => {
    const id = new URL(url).pathname.split('/')[4]
    if (init.method === 'PUT') return put(id, JSON.parse(init.body as string))
    return Response.json(rows.get(id))
  }) as typeof globalThis.fetch
  /** What another app (a newer NoteFlare) writes. */
  const write = (fields: Partial<PutNoteBody>) => {
    const cur = rows.get(ID)
    put(ID, { title: '', body: '', color: 'default', labels: [], pinned: false, archived: false, trashedAt: null, position: 1, ...fields, baseVersion: cur?.version ?? 0 })
  }
  const read = () => rows.get(ID)!
  const client = new NoteFlareClient({ url: 'https://notes.test', token: 't', fetch })
  return { client, write, read }
}

describe('SDK: fields from a newer app version', () => {
  it('keeps them when a note is edited', async () => {
    const { client, write, read } = setup()
    write({ title: 'Old', body: 'milk', extra })
    const note = await client.update(ID, { title: 'New' })
    expect(read()).toMatchObject({ title: 'New', body: 'milk', extra })
    expect('extra' in note).toBe(true)
  })

  it('keeps a change made elsewhere through a 409 retry', async () => {
    const { client, write, read } = setup()
    write({ title: 'Groceries', body: 'milk', extra })
    const mine = await client.get(ID)
    const changed = { future: { kind: 'checklist', items: [1, 2, 3] } }
    write({ title: 'Groceries', body: 'milk', extra: changed })
    await client.save({ ...mine, title: 'Groceries – Saturday' })
    expect(read()).toMatchObject({ title: 'Groceries – Saturday', extra: changed })
  })

  it('keeps a reminder and the original import dates the same way, and clears the reminder when asked', async () => {
    const { client, write, read } = setup()
    write({ title: 'Meeting', body: 'prep', reminder: 1_900_000_000_000, importedCreatedAt: 1_500_000_000_000, importedUpdatedAt: 1_600_000_000_000 })
    await client.update(ID, { title: 'Meeting at 10' })
    expect(read()).toMatchObject({ title: 'Meeting at 10', reminder: 1_900_000_000_000, importedCreatedAt: 1_500_000_000_000 })
    await client.update(ID, { reminder: null })
    expect(read()).not.toHaveProperty('reminder')
    expect(read().importedCreatedAt).toBe(1_500_000_000_000)
  })
})
