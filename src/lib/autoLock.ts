/** Minutes of idle time before the vault locks; 0 = never (only closing the tab or app locks it). Per device. */
export const AUTO_LOCK_OPTIONS = [5, 15, 60, 240, 0] as const
export type AutoLock = (typeof AUTO_LOCK_OPTIONS)[number]
export const DEFAULT_AUTO_LOCK: AutoLock = 15
const KEY = 'autoLock'
export const AUTO_LOCK_EVENT = 'noteflare:auto-lock'

export function readAutoLock(): AutoLock {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULT_AUTO_LOCK
    const v = Number(raw)
    return (AUTO_LOCK_OPTIONS as readonly number[]).includes(v) ? (v as AutoLock) : DEFAULT_AUTO_LOCK
  } catch {
    return DEFAULT_AUTO_LOCK
  }
}

export function writeAutoLock(v: AutoLock): void {
  try {
    localStorage.setItem(KEY, String(v))
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(AUTO_LOCK_EVENT))
}

export function autoLockMs(v: AutoLock): number | null {
  return v === 0 ? null : v * 60_000
}
