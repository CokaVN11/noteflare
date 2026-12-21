/**
 * On-device cache in IndexedDB. It holds the notes the server holds, as plain
 * text, plus the queue of changes not yet synced. Anyone who can read this
 * browser profile can read the notes.
 *
 * If IndexedDB isn't available (some private modes) or a write fails (storage
 * full), calls degrade to no-ops and NoteFlare runs online-only; `available`
 * and the result of `putNotes` / `putOutbox` let the caller tell the user.
 */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { NoteRecord, PutNoteBody } from '../../../shared/types'

export type OutboxEntry =
  | {
      id: string
      kind: 'put'
      body: PutNoteBody
      seq: number
      /** The server copy this edit started from, for a three-way merge on conflict. */
      base?: NoteRecord
    }
  | { id: string; kind: 'delete'; seq: number }

export interface Meta {
  email: string
  /** Server `updatedAt` of the newest change pulled so far. */
  lastSync: number
}

interface Schema extends DBSchema {
  notes: { key: string; value: NoteRecord }
  outbox: { key: string; value: OutboxEntry }
  kv: { key: string; value: unknown }
}

export interface LocalStore {
  /** False when the database can't be opened on this device. */
  available(): Promise<boolean>
  getMeta(): Promise<Meta | null>
  setMeta(patch: Partial<Meta>): Promise<void>
  allNotes(): Promise<NoteRecord[]>
  /** Returns false when the rows couldn't be stored (no IndexedDB, storage full). */
  putNotes(rows: NoteRecord[]): Promise<boolean>
  deleteNotes(ids: string[]): Promise<void>
  allOutbox(): Promise<OutboxEntry[]>
  /** Returns false when the change couldn't be stored: it then lives only in memory. */
  putOutbox(e: OutboxEntry): Promise<boolean>
  deleteOutbox(id: string): Promise<void>
  clear(): Promise<void>
  /** Empty the cache, close it and delete the database. Later calls are no-ops. */
  destroy(): Promise<void>
}

export function createLocalStore(name = 'noteflare'): LocalStore {
  let dbp: Promise<IDBPDatabase<Schema> | null> | null = null
  /** Destroyed on purpose (sign-out): writes are no-ops by design, not failures. */
  let closed = false

  const db = () =>
    (dbp ??= (async () => {
      try {
        if (typeof indexedDB === 'undefined') return null
        return await openDB<Schema>(name, 2, {
          upgrade(d, oldVersion, _newVersion, tx) {
            if (oldVersion < 1) {
              d.createObjectStore('notes', { keyPath: 'id' })
              d.createObjectStore('outbox', { keyPath: 'id' })
              d.createObjectStore('kv')
            } else if (oldVersion < 2) {
              // Version 1 cached encrypted notes and wrapped keys. Rows of that shape
              // can't be read as notes, and their queued pushes would be rejected.
              void tx.objectStore('notes').clear()
              void tx.objectStore('outbox').clear()
              void tx.objectStore('kv').clear()
            }
          },
          // Another tab is deleting the database (sign-out): let go so it can.
          blocking(_cur, _next, event) {
            ;(event.target as IDBDatabase).close()
          },
        })
      } catch {
        return null
      }
    })())

  /** Run against the database, or return `fallback` if it isn't usable. */
  async function run<T>(fallback: T, fn: (d: IDBPDatabase<Schema>) => Promise<T>): Promise<T> {
    const d = await db()
    if (!d) return fallback
    try {
      return await fn(d)
    } catch (err) {
      console.warn('Local cache error', err)
      return fallback
    }
  }

  /** A write whose failure the caller must know about. */
  const write = async (fn: (d: IDBPDatabase<Schema>) => Promise<unknown>) =>
    (await run(false, async (d) => (await fn(d), true))) || closed

  const store: LocalStore = {
    available: async () => closed || !!(await db()),
    getMeta: () => run(null, async (d) => ((await d.get('kv', 'meta')) as Meta | undefined) ?? null),
    setMeta: (patch) =>
      run(undefined, async (d) => {
        const tx = d.transaction('kv', 'readwrite')
        const cur = ((await tx.store.get('meta')) as Meta | undefined) ?? { email: '', lastSync: 0 }
        await tx.store.put({ ...cur, ...patch }, 'meta')
        await tx.done
      }),
    allNotes: () => run([], (d) => d.getAll('notes')),
    putNotes: (rows) =>
      write(async (d) => {
        if (!rows.length) return
        const tx = d.transaction('notes', 'readwrite')
        await Promise.all([...rows.map((r) => tx.store.put(r)), tx.done])
      }),
    deleteNotes: (ids) =>
      run(undefined, async (d) => {
        if (!ids.length) return
        const tx = d.transaction('notes', 'readwrite')
        await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
      }),
    allOutbox: () => run([], (d) => d.getAll('outbox')),
    putOutbox: (e) => write((d) => d.put('outbox', e)),
    deleteOutbox: (id) => run(undefined, (d) => d.delete('outbox', id)),
    clear: () =>
      run(undefined, async (d) => {
        const tx = d.transaction(['notes', 'outbox', 'kv'], 'readwrite')
        await Promise.all([
          tx.objectStore('notes').clear(),
          tx.objectStore('outbox').clear(),
          tx.objectStore('kv').clear(),
          tx.done,
        ])
      }),
    async destroy() {
      // Empty first: deleting can stay blocked by a tab that doesn't let go.
      await store.clear()
      const d = await db()
      closed = true
      dbp = Promise.resolve(null)
      d?.close()
      if (typeof indexedDB === 'undefined') return
      await Promise.race([deleteDB(name).catch(() => {}), new Promise((r) => setTimeout(r, 2000))])
    },
  }
  return store
}

/** The app-wide store. */
export const localStore = createLocalStore('noteflare')
