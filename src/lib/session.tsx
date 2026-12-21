import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError } from './api'
import { localStore } from './sync/localStore'
import { blobCache } from './blobCache'
import { disablePush } from './push'
import { keepOfflineCopy } from './pwa'

const SIGN_OUT_CHANNEL = 'noteflare:sign-out'

/**
 * Remove everything NoteFlare keeps on this device: the cached notes, the
 * unsynced changes and the cached images (IndexedDB), settings (localStorage), the
 * saved app (Cache Storage and the service worker). Other open tabs are told to sign
 * out. Each step is best-effort so sign-out always finishes.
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

type Status = 'loading' | 'unauthorized' | 'access-missing' | 'access-setup' | 'error' | 'offline-empty' | 'ready'

interface SessionState {
  status: Status
  email: string | null
  /** This deployment can store image attachments. Unknown (false) while offline. */
  attachments: boolean
  /** Sign out of Cloudflare Access and remove everything NoteFlare stored on this device. */
  signOut(): Promise<void>
}

const SessionContext = createContext<SessionState | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [email, setEmail] = useState<string | null>(null)
  const [attachments, setAttachments] = useState(false)

  useEffect(() => {
    ;(async () => {
      const cached = await localStore.getMeta()
      try {
        const me = await api.me()
        // Another account signed in on this browser: its cache must not mix with ours.
        if (cached?.email && cached.email !== me.email) await Promise.all([localStore.clear(), blobCache.clear()])
        await localStore.setMeta({ email: me.email })
        setEmail(me.email)
        setAttachments(!!me.attachments)
        keepOfflineCopy()
        setStatus('ready')
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.status !== 401) return setStatus('error')
          const { reason, setup } = (e.body as { reason?: string; setup?: boolean } | null) ?? {}
          if (reason !== 'access_not_set_up') return setStatus('unauthorized')
          return setStatus(setup ? 'access-setup' : 'access-missing')
        }
        // No connection: start from the copy kept on this device.
        if (cached?.email) {
          setEmail(cached.email)
          setStatus('ready')
        } else {
          setStatus('offline-empty')
        }
      }
    })()
  }, [])

  // Another tab signed out: leave too.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL)
    channel.onmessage = () => location.replace('/cdn-cgi/access/logout')
    return () => channel.close()
  }, [])

  const signOut = useCallback(async () => {
    await wipeDevice()
    location.replace('/cdn-cgi/access/logout')
  }, [])

  return <SessionContext.Provider value={{ status, email, attachments, signOut }}>{children}</SessionContext.Provider>
}

export function useSession() {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>')
  return ctx
}
