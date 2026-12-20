/**
 * On-device cache in IndexedDB. It holds exactly what the server holds —
 * ciphertext and the wrapped vault keys — plus the queue of changes not yet
 * synced. Nothing here is readable without the passphrase, unless the user
 * chose "Remember on this device": then the data key is kept here too, as a
 * non-extractable CryptoKey (see rememberDevice.ts).
 *
 * If IndexedDB isn't available (some private modes) or a write fails (storage
 * full), calls degrade to no-ops and NoteFlare runs online-only; `available`
 * and the result of `putNotes` / `putOutbox` let the caller tell the user.
 */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { EncryptedNote, PutNoteBody, VaultRecord } from '../../../shared/types'

export type OutboxEntry =
  | {
      id: string
      kind: 'put'
      body: PutNoteBody
      seq: number
      /** The server copy this edit started from, for a three-way merge on conflict. */
      base?: EncryptedNote
    }
  | { id: string; kind: 'delete'; seq: number }

/** A data key kept on this device so it opens without the passphrase. */
export interface DeviceKey {
  /** Non-extractable AES-GCM key: usable here, its bytes can't be read back. */
  key: CryptoKey
  /** The vault's `recoveryDek` when stored; it changes only when a new vault (a new data key) is created. */
  vault: string
  /** A known text encrypted with `key`, to prove the stored key still works. */
  check: string
  checkIv: string
}

export interface Meta {
  email: string
  hasVault: boolean
  /** Server `updatedAt` of the newest change pulled so far. */
  lastSync: number
}

interface Schema extends DBSchema {
  notes: { key: string; value: EncryptedNote }
  outbox: { key: string; value: OutboxEntry }
  kv: { key: string; value: unknown }
}

export interface LocalStore {
  /** False when the database can't be opened on this device. */
  available(): Promise<boolean>
  getMeta(): Promise<Meta | null>
  setMeta(patch: Partial<Meta>): Promise<void>
  getVault(): Promise<VaultRecord | null>
  setVault(v: VaultRecord): Promise<void>
  /** The remembered data key of this account, if any. */
  getDeviceKey(email: string): Promise<DeviceKey | null>
  /** Returns false when it couldn't be stored (no IndexedDB). */
  setDeviceKey(email: string, k: DeviceKey): Promise<boolean>
  deleteDeviceKey(email: string): Promise<void>
  allNotes(): Promise<EncryptedNote[]>
  /** Returns false when the rows couldn't be stored (no IndexedDB, storage full). */
  putNotes(rows: EncryptedNote[]): Promise<boolean>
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
        return await openDB<Schema>(name, 1, {
          upgrade(d) {
            d.createObjectStore('notes', { keyPath: 'id' })
            d.createObjectStore('outbox', { keyPath: 'id' })
            d.createObjectStore('kv')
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
        const cur = ((await tx.store.get('meta')) as Meta | undefined) ?? { email: '', hasVault: false, lastSync: 0 }
        await tx.store.put({ ...cur, ...patch }, 'meta')
        await tx.done
      }),
    getVault: () => run(null, async (d) => ((await d.get('kv', 'vault')) as VaultRecord | undefined) ?? null),
    setVault: (v) => run(undefined, async (d) => void (await d.put('kv', v, 'vault'))),
    getDeviceKey: (email) => run(null, async (d) => ((await d.get('kv', `deviceKey:${email}`)) as DeviceKey | undefined) ?? null),
    setDeviceKey: (email, k) => run(false, async (d) => (await d.put('kv', k, `deviceKey:${email}`), true)),
    deleteDeviceKey: (email) => run(undefined, (d) => d.delete('kv', `deviceKey:${email}`)),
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
export const localStore = createLocalStore(import.meta.env.VITE_DEMO === '1' ? 'noteflare-demo' : 'noteflare')
