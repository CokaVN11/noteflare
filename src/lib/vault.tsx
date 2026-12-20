import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { disablePush } from './push'
import type { PasskeyRecord, VaultRecord } from '../../shared/types'
import { api, ApiError } from './api'
import { localStore } from './sync/localStore'
import { blobCache } from './blobCache'
import { keepOfflineCopy } from './pwa'
import { transition } from './motion'
import { watchIdle } from './idleLock'
import { AUTO_LOCK_EVENT, autoLockMs, readAutoLock } from './autoLock'
import { createVault, newPasskeySalt, rewrapVault, unlockWithPasskey as unwrapWithPasskey, unlockWithPassphrase, unlockWithRecovery, wrapDekForPasskey, WrongSecretError } from './crypto'
import { createPasskey, getPasskeySecret, passkeysSupported } from './passkeys'
import { forgetKey, loadRememberedKey, rememberKey } from './rememberDevice'

const SIGN_OUT_CHANNEL = 'noteflare:sign-out'

/**
 * Remove everything NoteFlare keeps on this device: the encrypted notes, the
 * unsynced changes, the wrapped keys and the encrypted images (IndexedDB), settings (localStorage),
 * the saved app (Cache Storage and the service worker). Other open tabs are told
 * to sign out. Each step is best-effort so sign-out always finishes.
 */
async function wipeDevice() {
  // Reminder notifications: delete this device's rows on the server while the session still works.
  await Promise.race([disablePush().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 4000))])
  const steps: Promise<unknown>[] = [localStore.destroy(), blobCache.destroy()]
  try {
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL)
    channel.postMessage('sign-out')
    channel.close()
  } catch {
    /* no BroadcastChannel */
  }
  try {
    localStorage.clear()
    sessionStorage.clear()
  } catch {
    /* storage blocked */
  }
  if ('caches' in self) steps.push(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))))
  if ('serviceWorker' in navigator)
    steps.push(navigator.serviceWorker.getRegistrations().then((regs) => Promise.all(regs.map((r) => r.unregister()))))
  await Promise.allSettled(steps)
}

type Status = 'loading' | 'unauthorized' | 'access-missing' | 'access-setup' | 'error' | 'offline-empty' | 'setup' | 'locked' | 'unlocked'

interface VaultState {
  status: Status
  email: string | null
  /** Started without reaching the server; running from the copy on this device. */
  offline: boolean
  /** This deployment can store encrypted attachments. Unknown (false) while offline. */
  attachments: boolean
  dek: CryptoKey | null
  /** Create a vault and return the recovery code for the user to store. */
  setup(passphrase: string): Promise<string>
  /** Call once the user confirms they saved the recovery code. */
  finishSetup(): void
  /** `remember`: keep the data key on this device so it opens without the passphrase. */
  unlock(passphrase: string, remember?: boolean): Promise<void>
  /** This browser can unlock with a passkey (WebAuthn PRF). */
  passkeySupport: boolean
  /** Passkeys that can unlock this vault. */
  passkeys: PasskeyRecord[]
  unlockWithPasskey(remember?: boolean): Promise<void>
  /** Create a passkey on this device; the passphrase proves it's the owner and unwraps the key to copy. */
  addPasskey(passphrase: string, name: string): Promise<void>
  removePasskey(id: string): Promise<void>
  recover(code: string, newPassphrase: string, remember?: boolean): Promise<void>
  changePassphrase(current: string, next: string): Promise<void>
  /** This device keeps the data key and opens without the passphrase. */
  remembered: boolean
  /** Lock; also forgets the key this device remembered. */
  lock(): void
  /** Sign out of Cloudflare Access and remove everything NoteFlare stored on this device. */
  signOut(): Promise<void>
}

const VaultContext = createContext<VaultState | null>(null)

export function VaultProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [email, setEmail] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [attachments, setAttachments] = useState(false)
  const [dek, setDek] = useState<CryptoKey | null>(null)
  const [passkeySupport, setPasskeySupport] = useState(false)
  const [passkeys, setPasskeys] = useState<PasskeyRecord[]>([])
  const record = useRef<VaultRecord | null>(null)
  const [remembered, setRemembered] = useState(false)
  const emailRef = useRef<string | null>(null)
  emailRef.current = email

  /** Keep the vault record (and its passkeys) in memory and on this device for offline unlock. */
  const keepRecord = useCallback(async (next: VaultRecord) => {
    record.current = next
    setPasskeys(next.passkeys ?? [])
    await localStore.setVault(next)
  }, [])

  useEffect(() => {
    if (import.meta.env.VITE_DEMO !== '1') void passkeysSupported().then(setPasskeySupport) // passkeys need the server
  }, [])
  const pendingDek = useRef<CryptoKey | null>(null)

  useEffect(() => {
    ;(async () => {
      const cached = await localStore.getMeta()
      try {
        const me = await api.me()
        // Another account signed in on this browser: its cache must not mix with ours.
        if (cached?.email && cached.email !== me.email) await Promise.all([localStore.clear(), blobCache.clear()])
        await localStore.setMeta({ email: me.email, hasVault: me.hasVault })
        setEmail(me.email)
        setAttachments(!!me.attachments)
        if (!me.hasVault) return setStatus('setup')
        await keepRecord(await api.getVault())
        // The demo opens unlocked; its passphrase is shown in the banner for Lock / unlock.
        if (import.meta.env.VITE_DEMO === '1' && record.current) {
          const { DEMO_PASSPHRASE } = await import('./demo')
          setDek(await unlockWithPassphrase(record.current, DEMO_PASSPHRASE))
          return setStatus('unlocked')
        }
        const saved = record.current && (await loadRememberedKey(localStore, me.email, record.current))
        if (saved) {
          setDek(saved)
          setRemembered(true)
          return setStatus('unlocked')
        }
        setStatus('locked')
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.status !== 401) return setStatus('error')
          const { reason, setup } = (e.body as { reason?: string; setup?: boolean } | null) ?? {}
          if (reason !== 'access_not_set_up') return setStatus('unauthorized')
          return setStatus(setup ? 'access-setup' : 'access-missing')
        }
        // No connection: unlock from the wrapped keys kept on this device.
        const vault = await localStore.getVault()
        if (cached?.email && vault) {
          record.current = vault
          setPasskeys(vault.passkeys ?? [])
          setEmail(cached.email)
          setOffline(true)
          const saved = await loadRememberedKey(localStore, cached.email, vault)
          if (saved) {
            setDek(saved)
            setRemembered(true)
            return setStatus('unlocked')
          }
          setStatus('locked')
        } else {
          setStatus('offline-empty')
        }
      }
    })()
  }, [keepRecord])

  const lock = useCallback(() => {
    setDek(null)
    pendingDek.current = null
    setRemembered(false)
    if (emailRef.current) void forgetKey(localStore, emailRef.current)
    setStatus((s) => (s === 'unlocked' ? 'locked' : s))
  }, [])

  // The auto-lock time is a per-device setting, changed in the account menu (or in another tab).
  const [autoLock, setAutoLock] = useState(readAutoLock)
  useEffect(() => {
    const sync = () => setAutoLock(readAutoLock())
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'autoLock' || e.key === null) sync()
    }
    window.addEventListener(AUTO_LOCK_EVENT, sync)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(AUTO_LOCK_EVENT, sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  // Auto-lock when idle.
  useEffect(() => {
    const ms = autoLockMs(autoLock)
    // A remembered device opens without the passphrase anyway: locking it on idle protects nothing.
    if (status !== 'unlocked' || ms === null || remembered) return
    return watchIdle(ms, lock)
  }, [status, lock, autoLock, remembered])

  /** After a successful unlock: keep the key on this device if asked. Best-effort. */
  const maybeRemember = useCallback(async (key: CryptoKey, remember: boolean | undefined) => {
    if (!remember || !emailRef.current || !record.current) return
    try {
      setRemembered(await rememberKey(localStore, emailRef.current, key, record.current))
    } catch {
      setRemembered(false)
    }
  }, [])

  const setup = useCallback(async (passphrase: string) => {
    const created = await createVault(passphrase)
    const { version } = await api.putVault(created.record)
    record.current = { ...created.record, version }
    await localStore.setVault(record.current)
    await localStore.setMeta({ hasVault: true })
    keepOfflineCopy()
    pendingDek.current = created.dek
    return created.recoveryCode
  }, [])

  const finishSetup = useCallback(() => {
    if (!pendingDek.current) return
    const key = pendingDek.current
    pendingDek.current = null
    transition(() => {
      setDek(key)
      setStatus('unlocked')
    })
  }, [])

  const unlock = useCallback(async (passphrase: string, remember?: boolean) => {
    if (!record.current) record.current = await api.getVault()
    const key = await unlockWithPassphrase(record.current, passphrase)
    await maybeRemember(key, remember)
    keepOfflineCopy()
    transition(() => {
      setDek(key)
      setStatus('unlocked')
    })
  }, [maybeRemember])

  const unlockWithPasskey = useCallback(async (remember?: boolean) => {
    const list = record.current?.passkeys ?? []
    const { id, prf } = await getPasskeySecret(list)
    const pk = list.find((p) => p.id === id)
    if (!pk) throw new WrongSecretError()
    const key = await unwrapWithPasskey(pk.wrappedDek, prf, id)
    await maybeRemember(key, remember)
    keepOfflineCopy()
    transition(() => {
      setDek(key)
      setStatus('unlocked')
    })
  }, [maybeRemember])

  const addPasskey = useCallback(
    async (passphrase: string, name: string) => {
      const latest = await api.getVault()
      // Check the passphrase before creating anything on the device.
      const copy = await unlockWithPassphrase(latest, passphrase, true)
      const salt = newPasskeySalt()
      const { id, prf } = await createPasskey(email ?? 'NoteFlare', salt)
      const wrappedDek = await wrapDekForPasskey(copy, prf, id)
      // Prove the new copy unwraps before saving it.
      await unwrapWithPasskey(wrappedDek, prf, id)
      const added = await api.addPasskey({ id, name, salt, wrappedDek })
      await keepRecord({ ...latest, passkeys: [...(latest.passkeys ?? []).filter((p) => p.id !== id), added] })
    },
    [email, keepRecord],
  )

  const removePasskey = useCallback(
    async (id: string) => {
      await api.removePasskey(id).catch((e) => {
        if (!(e instanceof ApiError && e.status === 404)) throw e // already gone: fine
      })
      const cur = record.current ?? (await api.getVault())
      await keepRecord({ ...cur, passkeys: (cur.passkeys ?? []).filter((p) => p.id !== id) })
    },
    [keepRecord],
  )

  const saveRewrap = useCallback(
    async (secret: { passphrase: string } | { recoveryCode: string }, next: string) => {
      record.current = await api.getVault() // always start from the latest copy before overwriting
      const res = await rewrapVault(record.current, secret, next)
      const { version } = await api.putVault(res.record)
      // The data key is unchanged, so every passkey keeps working.
      await keepRecord({ ...res.record, version })
      return res.dek
    },
    [keepRecord],
  )

  const recover = useCallback(
    async (code: string, newPassphrase: string, remember?: boolean) => {
      if (!record.current) record.current = await api.getVault()
      await unlockWithRecovery(record.current, code) // check the code first
      const key = await saveRewrap({ recoveryCode: code }, newPassphrase)
      await maybeRemember(key, remember)
      transition(() => {
        setDek(key)
        setStatus('unlocked')
      })
    },
    [saveRewrap, maybeRemember],
  )

  const changePassphrase = useCallback(
    async (current: string, next: string) => {
      setDek(await saveRewrap({ passphrase: current }, next))
    },
    [saveRewrap],
  )

  // Another tab signed out: drop the key and leave too.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL)
    channel.onmessage = () => {
      setDek(null)
      pendingDek.current = null
      record.current = null
      location.replace('/cdn-cgi/access/logout')
    }
    return () => channel.close()
  }, [])

  const signOut = useCallback(async () => {
    setDek(null)
    pendingDek.current = null
    record.current = null
    await wipeDevice()
    location.replace('/cdn-cgi/access/logout')
  }, [])

  return (
    <VaultContext.Provider
      value={{ status, email, offline, attachments, dek, setup, finishSetup, unlock, passkeySupport, passkeys, unlockWithPasskey, addPasskey, removePasskey, recover, changePassphrase, remembered, lock, signOut }}
    >
      {children}
    </VaultContext.Provider>
  )
}

export function useVault() {
  const ctx = useContext(VaultContext)
  if (!ctx) throw new Error('useVault must be used inside <VaultProvider>')
  return ctx
}
