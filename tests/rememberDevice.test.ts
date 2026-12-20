import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { VaultRecord } from '../shared/types'
import { createLocalStore, type LocalStore } from '../src/lib/sync/localStore'
import { forgetKey, loadRememberedKey, rememberKey } from '../src/lib/rememberDevice'

const record = (recoveryDek: string): VaultRecord => ({
  kdf: { name: 'argon2id', salt: 'c2FsdHNhbHRzYWx0c2FsdA==', memoryKiB: 65536, iterations: 3, parallelism: 1 },
  wrappedDek: 'd3JhcHBlZA==',
  recoveryDek,
  version: 1,
})
const newKey = (extractable = false) => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt'])

let store: LocalStore
let n = 0
beforeEach(() => {
  store = createLocalStore(`remember-${++n}`)
})

describe('remember on this device', () => {
  it('stores the key and loads it back, still non-extractable', async () => {
    const dek = await newKey()
    expect(await rememberKey(store, 'a@x.com', dek, record('r1'))).toBe(true)
    const loaded = await loadRememberedKey(store, 'a@x.com', record('r1'))
    expect(loaded).toBeInstanceOf(CryptoKey)
    expect(loaded!.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', loaded!)).rejects.toThrow()
    // Same key: what it encrypts, the original decrypts.
    const iv = new Uint8Array(12)
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, loaded!, new TextEncoder().encode('hi'))
    expect(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, dek, ct))).toBe('hi')
  })

  it('stores no raw key bytes', async () => {
    await rememberKey(store, 'a@x.com', await newKey(), record('r1'))
    const saved = await store.getDeviceKey('a@x.com')
    expect(Object.keys(saved!).sort()).toEqual(['check', 'checkIv', 'key', 'vault'])
    expect(saved!.key).toBeInstanceOf(CryptoKey)
  })

  it('refuses an extractable key', async () => {
    await expect(rememberKey(store, 'a@x.com', await newKey(true), record('r1'))).rejects.toThrow()
    expect(await store.getDeviceKey('a@x.com')).toBeNull()
  })

  it('forget deletes the key', async () => {
    await rememberKey(store, 'a@x.com', await newKey(), record('r1'))
    await forgetKey(store, 'a@x.com')
    expect(await store.getDeviceKey('a@x.com')).toBeNull()
    expect(await loadRememberedKey(store, 'a@x.com', record('r1'))).toBeNull()
  })

  it('a key of another vault is deleted, not used', async () => {
    await rememberKey(store, 'a@x.com', await newKey(), record('r1'))
    expect(await loadRememberedKey(store, 'a@x.com', record('r2'))).toBeNull()
    expect(await store.getDeviceKey('a@x.com')).toBeNull()
  })

  it('a key that fails its check is deleted', async () => {
    await rememberKey(store, 'a@x.com', await newKey(), record('r1'))
    const saved = (await store.getDeviceKey('a@x.com'))!
    await store.setDeviceKey('a@x.com', { ...saved, key: await newKey() })
    expect(await loadRememberedKey(store, 'a@x.com', record('r1'))).toBeNull()
    expect(await store.getDeviceKey('a@x.com')).toBeNull()
  })

  it('another account does not get it', async () => {
    await rememberKey(store, 'a@x.com', await newKey(), record('r1'))
    expect(await loadRememberedKey(store, 'b@x.com', record('r1'))).toBeNull()
    expect(await store.getDeviceKey('a@x.com')).not.toBeNull()
  })

  it('the account cache wipe removes it', async () => {
    await rememberKey(store, 'a@x.com', await newKey(), record('r1'))
    await store.clear()
    expect(await store.getDeviceKey('a@x.com')).toBeNull()
  })
})
