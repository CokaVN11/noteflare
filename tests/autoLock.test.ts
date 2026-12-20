import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTO_LOCK_OPTIONS, autoLockMs, readAutoLock, writeAutoLock } from '../src/lib/autoLock'
import { watchIdle } from '../src/lib/idleLock'

let clock = 0
const now = () => clock
let store: Map<string, string>

beforeEach(() => {
  vi.useFakeTimers()
  clock = 0
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('auto-lock time', () => {
  it('defaults to 15 minutes when nothing is stored', () => {
    expect(readAutoLock()).toBe(15)
    expect(autoLockMs(readAutoLock())).toBe(900_000)
  })

  it('ignores garbage', () => {
    for (const raw of ['abc', '7', '']) {
      store.set('autoLock', raw)
      expect(readAutoLock()).toBe(15)
    }
  })

  it('round-trips every option', () => {
    for (const v of AUTO_LOCK_OPTIONS) {
      writeAutoLock(v)
      expect(readAutoLock()).toBe(v)
    }
  })

  it('locks once, exactly at the chosen time', () => {
    for (const v of AUTO_LOCK_OPTIONS) {
      const ms = autoLockMs(v)
      if (ms === null) continue
      const onIdle = vi.fn()
      clock = 0
      const stop = watchIdle(ms, onIdle, now)
      clock += ms - 1
      vi.advanceTimersByTime(ms - 1)
      expect(onIdle).not.toHaveBeenCalled()
      clock += 1
      vi.advanceTimersByTime(1)
      expect(onIdle).toHaveBeenCalledTimes(1)
      stop()
    }
  })

  it('never has no timeout', () => {
    expect(autoLockMs(0)).toBeNull()
  })
})
