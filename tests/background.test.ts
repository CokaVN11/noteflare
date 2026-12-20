import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACKGROUNDS, applyBackground, backgroundColor, readBackground, saveBackground } from '../src/lib/background'

let store: Map<string, string>
beforeEach(() => {
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
})
afterEach(() => vi.unstubAllGlobals())

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
const token = (block: string) => new RegExp(`${block}\\s*\\{[^}]*?--background:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1]

describe('background presets', () => {
  it('falls back to default', () => {
    expect(readBackground()).toBe('default')
    store.set('background', 'nope')
    expect(readBackground()).toBe('default')
  })

  it('round-trips every preset', () => {
    for (const b of BACKGROUNDS) {
      saveBackground(b.id)
      expect(readBackground()).toBe(b.id)
    }
  })

  it('default equals the theme tokens', () => {
    expect(backgroundColor('default', false)).toBe(token(':root'))
    expect(backgroundColor('default', true)).toBe(token('\\.dark'))
  })

  it('has a light and a dark value that differ', () => {
    for (const b of BACKGROUNDS) {
      expect(b.light).toMatch(/^#[0-9a-f]{6}$/i)
      expect(b.dark).toMatch(/^#[0-9a-f]{6}$/i)
      expect(b.light).not.toBe(b.dark)
    }
  })

  it('applies the override and the theme-color meta', () => {
    const setProperty = vi.fn()
    const removeProperty = vi.fn()
    const meta = { setAttribute: vi.fn() }
    vi.stubGlobal('document', { documentElement: { style: { setProperty, removeProperty } }, querySelector: () => meta })
    applyBackground('default', false)
    expect(removeProperty).toHaveBeenCalledWith('--background')
    expect(setProperty).not.toHaveBeenCalled()
    applyBackground('blue', true)
    expect(setProperty).toHaveBeenCalledWith('--background', backgroundColor('blue', true))
    expect(meta.setAttribute).toHaveBeenLastCalledWith('content', backgroundColor('blue', true))
  })
})
