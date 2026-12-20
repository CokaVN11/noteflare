/**
 * Keeps the indentation of plain lines visible in the rendered note.
 *
 * Markdown drops the spaces and tabs a paragraph line starts with. Before
 * rendering, such lines get an invisible mark in front, which makes the
 * indentation ordinary text that the parser keeps; the view then shows it as
 * typed (`splitIndent`). Only the copy handed to the renderer is changed, never
 * the note. Lines whose indentation means something in Markdown (list items and
 * their continuation lines, quotes, headings, tables, fenced code) are left alone.
 */

/** Zero-width space: not whitespace for the parser, invisible if it ever reaches the screen. */
export const INDENT_MARK = '\u200B'

const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/
const LIST_RE = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]|$)/
/** After the indentation: the start of a block Markdown reads itself. */
const BLOCK_RE = /^(?:>|#{1,6}(?:\s|$)|\||(?:[-*_][ \t]*){3,}$)/
/** The row under a table's header: dashes between pipes. */
const TABLE_RE = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/

export function keepIndent(source: string): string {
  if (!/^[ \t]+\S/m.test(source)) return source
  let fence: string | null = null
  let inList = false
  let inTable = false
  return source
    .split('\n')
    .map((line, i, lines) => {
      const f = FENCE_RE.exec(line)
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null
        return line
      }
      if (f) {
        fence = f[1]
        return line
      }
      if (!line.trim()) {
        inTable = false
        return line
      }
      // A table written without the pipe in front: its rows run to the next blank line.
      const next = lines[i + 1] ?? ''
      if (!inTable && line.includes('|') && next.includes('|') && TABLE_RE.test(next)) inTable = true
      if (inTable) return line
      if (LIST_RE.test(line)) {
        inList = true
        return line
      }
      const indent = /^[ \t]*/.exec(line)![0]
      if (!indent) {
        inList = false
        return line
      }
      // Indented text under a list item belongs to that item.
      if (inList || BLOCK_RE.test(line.slice(indent.length))) return line
      return INDENT_MARK + line
    })
    .join('\n')
}

const MARKED_RE = /(^|\n)\u200B([ \t]+)/g

/** Splits rendered text into plain parts and the indentations `keepIndent` marked. */
export function splitIndent(text: string): (string | { indent: string })[] {
  if (!text.includes(INDENT_MARK)) return [text]
  const out: (string | { indent: string })[] = []
  let last = 0
  for (const m of text.matchAll(MARKED_RE)) {
    const before = text.slice(last, m.index) + m[1]
    if (before) out.push(before)
    out.push({ indent: m[2] })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
