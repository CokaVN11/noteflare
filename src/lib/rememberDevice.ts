/**
 * "Remember on this device": keep the data key in IndexedDB so this browser opens
 * the notes without the passphrase. Only the non-extractable CryptoKey is stored
 * (the browser can use it, nobody can read its bytes back); never the passphrase,
 * the recovery code or any raw key bytes. Stored per account email.
 */
import type { VaultRecord } from '../../shared/types'
import { fromB64, toB64 } from './crypto'
import type { LocalStore } from './sync/localStore'

const CHECK_TEXT = 'noteflare:remembered-key'
const CHECK_AAD = new TextEncoder().encode('noteflare:device-key')

/** Store `dek` for `email`. Refuses an extractable key. Returns false if it couldn't be stored. */
export async function rememberKey(store: LocalStore, email: string, dek: CryptoKey, record: VaultRecord): Promise<boolean> {
  if (dek.extractable) throw new Error('Refusing to store an extractable key')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const check = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: CHECK_AAD }, dek, new TextEncoder().encode(CHECK_TEXT))
  return store.setDeviceKey(email, { key: dek, vault: record.recoveryDek, check: toB64(new Uint8Array(check)), checkIv: toB64(iv) })
}

/**
 * The remembered key of `email`, if it still opens this vault. A key from another
 * vault (reset, other account) or one that no longer works is deleted.
 */
export async function loadRememberedKey(store: LocalStore, email: string, record: VaultRecord): Promise<CryptoKey | null> {
  const saved = await store.getDeviceKey(email)
  if (!saved) return null
  try {
    if (!(saved.key instanceof CryptoKey) || saved.key.extractable || saved.vault !== record.recoveryDek) throw new Error('mismatch')
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(saved.checkIv), additionalData: CHECK_AAD },
      saved.key,
      fromB64(saved.check),
    )
    if (new TextDecoder().decode(pt) !== CHECK_TEXT) throw new Error('mismatch')
    return saved.key
  } catch {
    await store.deleteDeviceKey(email)
    return null
  }
}

export function forgetKey(store: LocalStore, email: string): Promise<void> {
  return store.deleteDeviceKey(email)
}
