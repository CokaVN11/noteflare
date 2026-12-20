import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '@tanstack/markdown/react'
import { INDENT_MARK as M, keepIndent, splitIndent } from '../src/lib/indent'

const html = (source: string) => renderToStaticMarkup(<Markdown>{source}</Markdown>)

describe('keepIndent', () => {
  it('marks plain lines that start with spaces or tabs', () => {
    expect(keepIndent('SELECT *\n  FROM t\n\tWHERE a = 1')).toBe(`SELECT *\n${M}  FROM t\n${M}\tWHERE a = 1`)
    expect(keepIndent('  first line\nnext')).toBe(`${M}  first line\nnext`)
  })
  it('returns the same text when nothing is indented', () => {
    const s = 'a\n\nb\n- c'
    expect(keepIndent(s)).toBe(s)
  })
  it.each([
    ['nested lists', '- a\n  - b\n    - c\n1. one\n   2. two'],
    ['indented checklists', '- [ ] a\n  - [x] b\n    - [ ] c'],
    ['text under a list item', '- a\n  more of a\n\n  second paragraph of a'],
    ['quotes, headings and tables', 'x\n  > quote\n  # title\n  | a | b |\n  ---'],
    ['tables without a pipe in front', 'Term\n  a | b\n  --|--\n  1 | 2\n\nx'],
    ['fenced code', '```\n  code\n    more\n```\n~~~py\n\tx\n~~~'],
    ['blank lines with spaces', 'a\n   \nb'],
  ])('leaves %s alone', (_n, source) => {
    expect(keepIndent(source)).toBe(source)
  })
  it('marks indented text again once a list has ended', () => {
    expect(keepIndent('- a\n\nplain\n  indented')).toBe(`- a\n\nplain\n${M}  indented`)
  })
  it('the renderer keeps marked indentation, and renders lists as without it', () => {
    expect(html(keepIndent('a\n  b\n\t\tc'))).toBe(`<p>a\n${M}  b\n${M}\t\tc</p>`)
    const lists = '- a\n  - b\n    text\n- [ ] t\n  - [x] u\n\n1. one\n   still one'
    expect(html(keepIndent(lists))).toBe(html(lists))
  })
})

describe('splitIndent', () => {
  it('separates the marked indentation from the text', () => {
    expect(splitIndent(`a\n${M}  b\n${M}\tc`)).toEqual(['a\n', { indent: '  ' }, 'b\n', { indent: '\t' }, 'c'])
    expect(splitIndent(`${M}    a`)).toEqual([{ indent: '    ' }, 'a'])
  })
  it('gives back every character that was typed', () => {
    const source = 'x\n  y\n\t z  \n'
    const text = splitIndent(keepIndent(source)).map((p) => (typeof p === 'string' ? p : p.indent)).join('')
    expect(text).toBe(source)
  })
  it('passes other text through', () => {
    expect(splitIndent('plain\ntext')).toEqual(['plain\ntext'])
  })
})
