/**
 * Mounting the board in steps after unlocking. Rendering and laying out several hundred cards
 * in one go freezes the page for seconds on a phone; the first cards are shown at once and the
 * rest follow in steps sized to the device, with a pause for input between them. A step starts
 * when the cards before it have been measured (offscreen.ts): from then on the browser skips
 * them, so a step costs its own cards and not the whole board again.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { whenMeasured } from './offscreen'

/** Cards in the first paint: more than a screen holds. */
export const FIRST_CARDS = 24
const MIN_STEP = 4
const MAX_STEP = 96
/** What rendering one step may cost; the browser's layout of the new cards comes on top. */
const BUDGET_MS = 24

/** How many cards the next step adds, from what the last one cost; it at most doubles. */
export function nextStep(step: number, elapsedMs: number): number {
  const fits = elapsedMs > 0 ? Math.round((step * BUDGET_MS) / elapsedMs) : step * 2
  return Math.max(MIN_STEP, Math.min(MAX_STEP, step * 2, fits))
}

/** The first `count` cards of the board, pinned ones first. The same arrays once everything fits. */
export function firstCards<T>(pinned: T[], others: T[], count: number): { pinned: T[]; others: T[] } {
  if (count >= pinned.length + others.length) return { pinned, others }
  return { pinned: pinned.slice(0, count), others: others.slice(0, Math.max(0, count - pinned.length)) }
}

/**
 * How many of `total` cards to mount. Grows from `FIRST_CARDS` to `total` once `ready`, then stays
 * unlimited: only the first fill of the board is stepped, later changes show at once.
 */
export function useMountCount(total: number, ready: boolean): number {
  const [count, setCount] = useState(FIRST_CARDS)
  const done = useRef(false)
  const step = useRef(FIRST_CARDS)
  const stepping = useRef(false)
  const renderedAt = useRef(0)
  renderedAt.current = performance.now()

  // What rendering the last step cost: from the start of this render to its commit, so the
  // frames spent waiting between steps don't count.
  useLayoutEffect(() => {
    if (!stepping.current) return
    stepping.current = false
    step.current = nextStep(step.current, performance.now() - renderedAt.current)
  }, [count])

  useEffect(() => {
    if (!ready || done.current) return
    if (count >= total) {
      done.current = true
      return
    }
    let cancelled = false
    void whenMeasured().then(() => {
      if (cancelled) return
      stepping.current = true
      setCount((c) => c + step.current)
    })
    return () => {
      cancelled = true
    }
  }, [ready, count, total])

  return done.current ? Infinity : count
}
