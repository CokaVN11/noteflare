import { describe, expect, it } from 'vitest'
import { findMatches, foldText, noteMatches, searchTerms } from '../src/lib/search'

const note = (title: string, body = '', labels: string[] = []) => ({ title, body, labels })
const finds = (query: string, n: ReturnType<typeof note>) => noteMatches(n, searchTerms(query))
const marked = (text: string, query: string) => findMatches(text, searchTerms(query)).map(([a, b]) => text.slice(a, b))

describe('search matching', () => {
  it('ignores accents and case, in the query and in the note', () => {
    const n = note('Việc nhà', 'Nhớ ghi chú lại')
    for (const q of ['ghi chu', 'GHI CHÚ', 'ghi chú', 'Ghi Chu']) expect(finds(q, n), q).toBe(true)
    expect(finds('ghi chú', note('ghi chu'))).toBe(true)
    expect(finds('cafe', note('Café'))).toBe(true)
    expect(finds('ghi che', n)).toBe(false)
  })

  it('treats đ as d', () => {
    expect(finds('d', note('đ'))).toBe(true)
    expect(finds('duong', note('Đường đi'))).toBe(true)
    expect(finds('đường', note('duong'))).toBe(true)
  })

  it('matches accents typed as separate marks', () => {
    expect(finds('chú', note('chu\u0301'))).toBe(true)
    expect(finds('chu\u0301', note('chú'))).toBe(true)
  })

  it('finds several words in any order, across title, body and labels', () => {
    const n = note('Ghi chú', 'mua sữa', ['Việc nhà'])
    expect(finds('chu ghi', n)).toBe(true)
    expect(finds('sua viec ghi', n)).toBe(true)
    expect(finds('ghi banh', n)).toBe(false)
  })

  it('matches every note for an empty query', () => {
    expect(searchTerms('   ')).toEqual([])
    expect(finds('', note('x'))).toBe(true)
  })

  it('keeps marks that change the letter (not accents)', () => {
    expect(foldText('が')).not.toBe(foldText('か'))
  })
})

describe('findMatches', () => {
  it('marks the text as written, accents included', () => {
    expect(marked('Nhớ ghi chú lại', 'chu')).toEqual(['chú'])
    expect(marked('GHI CHÚ và ghi chu', 'ghi chu')).toEqual(['GHI', 'CHÚ', 'ghi', 'chu'])
    expect(marked('Đường đi', 'd')).toEqual(['Đ', 'đ'])
  })

  it('includes accents typed as separate marks', () => {
    expect(marked('chu\u0301 y', 'chu')).toEqual(['chu\u0301'])
  })

  it('merges overlapping matches and returns them in order', () => {
    const text = 'banana'
    expect(findMatches(text, searchTerms('ana nan'))).toEqual([[1, 5]])
  })

  it('returns nothing without terms or matches', () => {
    expect(findMatches('abc', [])).toEqual([])
    expect(findMatches('abc', ['x'])).toEqual([])
  })
})
