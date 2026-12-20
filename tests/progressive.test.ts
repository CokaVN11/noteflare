import { describe, expect, it } from 'vitest'
import { FIRST_CARDS, firstCards, nextStep } from '../src/lib/progressive'

describe('filling the board in steps', () => {
  const pinned = Array.from({ length: 30 }, (_, i) => `pinned ${i}`)
  const others = Array.from({ length: 300 }, (_, i) => `other ${i}`)

  it('shows a growing start of the same list and ends with every card in the same order', () => {
    let count = FIRST_CARDS
    let step = FIRST_CARDS
    let before = 0
    for (;;) {
      const shown = firstCards(pinned, others, count)
      const all = [...shown.pinned, ...shown.others]
      expect(all).toEqual([...pinned, ...others].slice(0, count))
      expect(all.length).toBeGreaterThan(before)
      before = all.length
      if (count >= pinned.length + others.length) {
        expect(shown.pinned).toBe(pinned)
        expect(shown.others).toBe(others)
        break
      }
      step = nextStep(step, 16)
      count += step
    }
  })

  it('shows nothing below the pinned notes until they are all there', () => {
    expect(firstCards(pinned, others, 10)).toEqual({ pinned: pinned.slice(0, 10), others: [] })
    expect(firstCards(pinned, others, Infinity)).toEqual({ pinned, others })
  })

  it('takes smaller steps when one was slow and larger ones when it was fast, within limits', () => {
    const slow = nextStep(48, 400)
    const fast = nextStep(48, 4)
    expect(slow).toBeLessThan(48)
    expect(fast).toBeGreaterThan(48)
    expect(nextStep(slow, 100_000)).toBeGreaterThan(0)
    let step = 48
    for (let i = 0; i < 20; i++) step = nextStep(step, 0.1)
    expect(step).toBe(nextStep(step, 0.1))
  })
})
