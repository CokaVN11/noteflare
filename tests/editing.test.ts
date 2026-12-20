import { describe, expect, it } from 'vitest'
import { applyEdit, continueList, fenced, inCodeBlock, indentLines, toggleChecklist, toggleCodeBlock, type Edit } from '../src/lib/editing'

/** Runs an edit on text with "|" marking the cursor (or two "|" a selection) and returns the result with markers. */
function run(marked: string, fn: (v: string, s: number, e: number) => Edit | null) {
  const s = marked.indexOf('|')
  const e = marked.lastIndexOf('|') - (marked.indexOf('|') === marked.lastIndexOf('|') ? 0 : 1)
  const value = marked.replace(/\|/g, '')
  const edit = fn(value, s, e)
  if (!edit) return null
  const out = applyEdit(value, edit)
  return edit.selStart === edit.selEnd
    ? out.slice(0, edit.selStart) + '|' + out.slice(edit.selStart)
    : out.slice(0, edit.selStart) + '|' + out.slice(edit.selStart, edit.selEnd) + '|' + out.slice(edit.selEnd)
}

describe('continueList', () => {
  it('continues bullets, checklists and numbered lists', () => {
    expect(run('- milk|', continueList)).toBe('- milk\n- |')
    expect(run('- [x] milk|', continueList)).toBe('- [x] milk\n- [ ] |')
    expect(run('  * a|', continueList)).toBe('  * a\n  * |')
    expect(run('9. nine|', continueList)).toBe('9. nine\n10. |')
    expect(run('1) one|', continueList)).toBe('1) one\n2) |')
  })
  it('splits an item when the cursor is in the middle', () => {
    expect(run('- [ ] buy| milk', continueList)).toBe('- [ ] buy\n- [ ] | milk')
  })
  it('ends the list on an empty item', () => {
    expect(run('- a\n- [ ] |', continueList)).toBe('- a\n|')
    expect(run('- a\n- |\nafter', continueList)).toBe('- a\n|\nafter')
  })
  it('leaves plain lines and the marker itself alone', () => {
    expect(run('hello|', continueList)).toBeNull()
    expect(run('-| a', continueList)).toBeNull()
    expect(run('|- a|', continueList)).toBeNull()
  })
})

describe('indentLines', () => {
  it('indents and outdents the current line', () => {
    expect(run('- a|', (v, s, e) => indentLines(v, s, e, false))).toBe('  - a|')
    expect(run('  - a|', (v, s, e) => indentLines(v, s, e, true))).toBe('- a|')
    expect(run('|- a', (v, s, e) => indentLines(v, s, e, true))).toBe('|- a')
  })
  it('indents every selected line', () => {
    expect(run('|a\nb|\nc', (v, s, e) => indentLines(v, s, e, false))).toBe('  |a\n  b|\nc')
  })
})

describe('toggleChecklist', () => {
  it('turns a plain line into a checklist item and back', () => {
    expect(run('buy milk|', toggleChecklist)).toBe('- [ ] buy milk|')
    expect(run('- [ ] buy milk|', toggleChecklist)).toBe('buy milk|')
  })
  it('converts bullets and numbers, keeping indentation', () => {
    expect(run('  - eggs|', toggleChecklist)).toBe('  - [ ] eggs|')
    expect(run('3. eggs|', toggleChecklist)).toBe('- [ ] eggs|')
  })
  it('starts a checklist on an empty line', () => {
    expect(run('|', toggleChecklist)).toBe('- [ ] |')
  })
  it('handles a selection over several lines, skipping blank ones', () => {
    expect(run('|a\n\nb|', toggleChecklist)).toBe('|- [ ] a\n\n- [ ] b|')
    expect(run('|- [ ] a\n- [x] b|', toggleChecklist)).toBe('|a\nb|')
  })
  it('mixed selections become all checklist items', () => {
    expect(run('|- [ ] a\nb|', toggleChecklist)).toBe('|- [ ] a\n- [ ] b|')
  })
})

describe('toggleCodeBlock', () => {
  it('wraps the current line and keeps the cursor in place', () => {
    expect(run('a\nSELECT| 1\nb', toggleCodeBlock)).toBe('a\n```\nSELECT| 1\n```\nb')
  })
  it('wraps every selected line', () => {
    expect(run('a\n|x = 1\n  y = 2|\nb', toggleCodeBlock)).toBe('a\n```\n|x = 1\n  y = 2|\n```\nb')
  })
  it('opens an empty block on an empty line', () => {
    expect(run('a\n|', toggleCodeBlock)).toBe('a\n```\n|\n```')
  })
  it('removes the fences when the cursor or the selection is inside a block', () => {
    expect(run('a\n```sql\nSELECT| 1\n```\nb', toggleCodeBlock)).toBe('a\nSELECT| 1\nb')
    expect(run('|```\nx\n  y\n```|', toggleCodeBlock)).toBe('|x\n  y|')
    expect(run('```|\nx\n```', toggleCodeBlock)).toBe('|x')
    expect(run('~~~\n|\n~~~', toggleCodeBlock)).toBe('|')
    expect(run('```\nnever closed|', toggleCodeBlock)).toBe('never closed|')
  })
  it('wrapping then unwrapping gives the text back', () => {
    const text = 'if (a) {\n\treturn `x`\n}'
    const wrapped = applyEdit(text, toggleCodeBlock(text, 0, text.length))
    expect(applyEdit(wrapped, toggleCodeBlock(wrapped, 5, 5))).toBe(text)
  })
  it('uses a longer fence around text that has one', () => {
    expect(fenced('a ``` b')).toBe('````\na ``` b\n````')
  })
  it('knows when a position is inside a block', () => {
    const v = 'a\n```\nb\n```\nc'
    expect(inCodeBlock(v, 0)).toBe(false)
    expect(inCodeBlock(v, 7)).toBe(true)
    expect(inCodeBlock(v, v.length)).toBe(false)
  })
})
