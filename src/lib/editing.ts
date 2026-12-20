/**
 * Plain-text editing helpers for the Markdown note editor. Each returns the
 * slice of text to replace and where the selection should land afterwards, so
 * the editor can apply it as one native edit (keeping the browser's undo).
 */

export interface Edit {
  /** Replace value.slice(from, to) with `text`. */
  from: number
  to: number
  text: string
  /** Selection after the edit, in the new value. */
  selStart: number
  selEnd: number
}

const LIST_RE = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/

const lineStart = (v: string, i: number) => v.lastIndexOf('\n', i - 1) + 1
const lineEnd = (v: string, i: number) => {
  const e = v.indexOf('\n', i)
  return e === -1 ? v.length : e
}

/**
 * Enter inside a list item: start the next item ("- ", "- [ ] ", "3. ").
 * Enter on an empty item: end the list instead. Returns null when the cursor
 * isn't in a list item, so the editor inserts a plain newline.
 */
export function continueList(value: string, start: number, end: number): Edit | null {
  if (start !== end) return null
  const ls = lineStart(value, start)
  const line = value.slice(ls, lineEnd(value, start))
  const m = LIST_RE.exec(line)
  if (!m || start < ls + m[0].length) return null

  const [prefix, indent, , num, delim, gap, task] = m
  if (line.slice(prefix.length).trim() === '') {
    // Empty item: remove its marker and end the list.
    return { from: ls, to: ls + line.length, text: '', selStart: ls, selEnd: ls }
  }
  const marker = num ? `${Number(num) + 1}${delim}` : m[2]
  const next = `\n${indent}${marker}${gap}${task ? '[ ] ' : ''}`
  return { from: start, to: end, text: next, selStart: start + next.length, selEnd: start + next.length }
}

/** Tab / Shift+Tab: indent or outdent every line the selection touches by two spaces. */
export function indentLines(value: string, start: number, end: number, outdent: boolean): Edit {
  const from = lineStart(value, start)
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
  const lines = value.slice(from, to).split('\n')
  let firstDelta = 0
  let total = 0
  const out = lines.map((l, i) => {
    let d: number
    let next: string
    if (outdent) {
      const n = l.startsWith('  ') ? 2 : l.startsWith(' ') || l.startsWith('\t') ? 1 : 0
      next = l.slice(n)
      d = -n
    } else {
      next = '  ' + l
      d = 2
    }
    if (i === 0) firstDelta = d
    total += d
    return next
  })
  const text = out.join('\n')
  const selStart = Math.max(from, start + firstDelta)
  return { from, to, text, selStart, selEnd: start === end ? selStart : end + total }
}

/**
 * Turns the selected lines into a checklist, or back into plain lines when
 * they all are checklist items already. Bullets become checklist items.
 */
export function toggleChecklist(value: string, start: number, end: number): Edit {
  const from = lineStart(value, start)
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
  const lines = value.slice(from, to).split('\n')
  const isTask = (l: string) => {
    const m = LIST_RE.exec(l)
    return !!m && !!m[6]
  }
  const content = lines.filter((l) => l.trim())
  const remove = content.length > 0 && content.every(isTask)

  const out = lines.map((l) => {
    if (!l.trim() && lines.length > 1) return l
    const m = LIST_RE.exec(l)
    if (remove) return m ? m[1] + l.slice(m[0].length) : l
    if (m && m[6]) return l
    if (m) return `${m[1]}${m[3] ? '-' : m[2]} [ ] ${l.slice(m[0].length)}`
    const indent = /^\s*/.exec(l)![0]
    return `${indent}- [ ] ${l.slice(indent.length)}`
  })
  const text = out.join('\n')
  // A collapsed cursor stays at the end of its line's text; a selection covers the edited lines.
  if (start === end) {
    const delta = text.length - (to - from)
    const pos = lines.length === 1 ? Math.max(from, start + delta) : from + text.length
    return { from, to, text, selStart: pos, selEnd: pos }
  }
  return { from, to, text, selStart: from, selEnd: from + text.length }
}

const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/

interface CodeBlock {
  /** Start of the opening fence line and end of the closing one (or of the text when it is never closed). */
  from: number
  to: number
  /** The lines between the fences. */
  inner: string
  /** Where `inner` starts in the text. */
  innerFrom: number
}

function codeBlocks(value: string): CodeBlock[] {
  const blocks: CodeBlock[] = []
  let pos = 0
  let open: { from: number; fence: string; innerFrom: number } | null = null
  for (const line of value.split('\n')) {
    const m = FENCE_RE.exec(line)
    if (open) {
      if (m && m[1][0] === open.fence[0] && m[1].length >= open.fence.length && !m[2].trim()) {
        blocks.push({ from: open.from, to: pos + line.length, innerFrom: open.innerFrom, inner: value.slice(open.innerFrom, Math.max(open.innerFrom, pos - 1)) })
        open = null
      }
    } else if (m) {
      open = { from: pos, fence: m[1], innerFrom: Math.min(value.length, pos + line.length + 1) }
    }
    pos += line.length + 1
  }
  if (open) blocks.push({ from: open.from, to: value.length, innerFrom: open.innerFrom, inner: value.slice(open.innerFrom) })
  return blocks
}

/** True when the range lies inside a fenced code block (its fence lines included). */
export function inCodeBlock(value: string, start: number, end = start) {
  return codeBlocks(value).some((b) => b.from <= start && end <= b.to)
}

/** `text` as a fenced code block; the fence is longer than any run of backticks inside. */
export function fenced(text: string) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}\n${text}\n${fence}`
}

/**
 * Wraps the selected lines (or the current line, or nothing on an empty line)
 * in a fenced code block. Inside a code block it removes the fences instead.
 */
export function toggleCodeBlock(value: string, start: number, end: number): Edit {
  const block = codeBlocks(value).find((b) => b.from <= start && end <= b.to)
  if (block) {
    const shift = block.innerFrom - block.from
    const at = Math.min(block.from + block.inner.length, Math.max(block.from, start - shift))
    return start === end
      ? { from: block.from, to: block.to, text: block.inner, selStart: at, selEnd: at }
      : { from: block.from, to: block.to, text: block.inner, selStart: block.from, selEnd: block.from + block.inner.length }
  }
  const from = lineStart(value, start)
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
  const body = value.slice(from, to)
  const text = fenced(body)
  const lead = text.indexOf('\n') + 1
  return start === end
    ? { from, to, text, selStart: start + lead, selEnd: start + lead }
    : { from, to, text, selStart: from + lead, selEnd: from + lead + body.length }
}

/** Applies an edit to a string (used by tests and as a fallback). */
export function applyEdit(value: string, e: Edit) {
  return value.slice(0, e.from) + e.text + value.slice(e.to)
}
