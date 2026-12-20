import { describe, expect, it } from 'vitest'
import { applyEdit } from '../src/lib/editing'
import { noteText } from '../src/lib/noteModel'
import { fencePasted, looksLikeCode, planPaste } from '../src/lib/paste'

const png = (name = 'a.png') => new File(['x'], name, { type: 'image/png' })
const base = { files: [png()], types: ['text/plain', 'Files'], text: 'hello', canAttach: true }

describe('planPaste', () => {
  it('keeps the text and the image', () => {
    const f = png()
    expect(planPaste({ ...base, files: [f] })).toEqual({ kind: 'attach', text: 'hello', images: [f] })
  })
  it('keeps the text with several images', () => {
    const files = [png('a.png'), png('b.png')]
    expect(planPaste({ ...base, files, types: ['text/plain', 'text/html', 'Files'] })).toEqual({ kind: 'attach', text: 'hello', images: files })
  })
  it.each([
    ['empty', ''],
    ['whitespace', ' \n\t '],
    ['file name', 'a.png'],
    ['url', 'https://example.com/a.png'],
  ])('ignores the text when it is %s', (_n, text) => {
    expect(planPaste({ ...base, text })).toMatchObject({ kind: 'attach', text: '' })
  })
  it.each(['text/html', 'text/rtf'])('pastes only the text for one image with %s', (type) => {
    expect(planPaste({ ...base, types: ['text/plain', type, 'Files'] })).toEqual({ kind: 'native' })
  })
  it('is native when attachments are off', () => {
    expect(planPaste({ ...base, canAttach: false })).toEqual({ kind: 'native' })
  })
  it('is native without image files', () => {
    const txt = new File(['x'], 'a.txt', { type: 'text/plain' })
    expect(planPaste({ ...base, files: [txt] })).toEqual({ kind: 'native' })
  })
  it('normalises newlines', () => {
    expect(planPaste({ ...base, text: 'a\r\nb' })).toMatchObject({ text: 'a\nb' })
  })
})

const SQL = 'SELECT id, name\n  FROM users u\n    JOIN orders o ON o.user_id = u.id\n WHERE o.total > 100\n ORDER BY name;'

describe('looksLikeCode', () => {
  it.each([
    ['SQL', SQL],
    ['SQL without a semicolon', 'SELECT *\nFROM notes\nWHERE id = 1'],
    ['an update', 'update users\nset name = \'a\'\nwhere id = 2'],
    ['JavaScript', 'function add(a, b) {\n  const sum = a + b\n  return sum\n}'],
    ['Python', 'def add(a, b):\n    total = a + b\n    return total'],
    ['JSON', '{\n  "name": "noteflare",\n  "tags": [\n    "a"\n  ]\n}'],
    ['HTML', '<ul>\n  <li>One</li>\n  <li>Two</li>\n</ul>'],
    ['CSS', '.card {\n  color: red;\n  padding: 4px;\n}'],
  ])('fences %s', (_n, text) => {
    expect(looksLikeCode(text)).toBe(true)
  })
  it.each([
    ['one line of code', 'const a = 1;'],
    ['prose', 'Dear Lan,\nThanks for the notes from Monday.\nI will send the rest tomorrow.'],
    ['prose that starts like SQL', 'Select the best photos\nfrom the trip and send them to mom'],
    ['prose with code words', 'let me know when you land\nreturn the keys to Minh\nimport the photos later'],
    ['a list', '- milk\n- eggs\n  - brown ones\n- bread'],
    ['a checklist', '- [ ] call the bank\n- [x] pay rent'],
    ['Markdown', '# Trip\n\nPack **light**.\n\n1. passport\n2. charger'],
    ['an address', 'Tran Van A\n12 Nguyen Hue, District 1\nHo Chi Minh City'],
    ['indented notes', 'Monday\n  dentist at 9\n  lunch with Hoa'],
    ['a block that is fenced already', '```js\nconst a = 1;\nconst b = 2;\n```'],
  ])('leaves %s alone', (_n, text) => {
    expect(looksLikeCode(text)).toBe(false)
  })
})

describe('code paste', () => {
  const noFiles = { files: [], types: ['text/plain'], canAttach: true }

  it('plans a code block for pasted code, and a normal paste for anything else', () => {
    expect(planPaste({ ...noFiles, text: SQL.replace(/\n/g, '\r\n') })).toEqual({ kind: 'code', text: SQL })
    expect(planPaste({ ...noFiles, text: 'Just two lines\nof plain text' })).toEqual({ kind: 'native' })
    expect(planPaste({ ...noFiles, text: SQL, canAttach: false })).toEqual({ kind: 'code', text: SQL })
  })
  it('pastes as usual inside a code block', () => {
    expect(planPaste({ ...noFiles, text: SQL, inCode: true })).toEqual({ kind: 'native' })
  })
  it('puts the block on its own lines and keeps every character of the code', () => {
    const before = 'Query: '
    const after = ' (slow)'
    const pasted = before + SQL + after
    const body = applyEdit(pasted, fencePasted(pasted, before.length, SQL))
    expect(body).toBe(`Query: \n\`\`\`\n${SQL}\n\`\`\`\n (slow)`)
    // "Copy text" gives the note back as it is stored: the code is in it unchanged.
    expect(noteText({ title: '', body })).toBe(body)
    expect(noteText({ title: 'T', body: `\n  ${SQL}\n\n` })).toBe(`T\n\n  ${SQL}`)
  })
  it('adds no blank lines when the paste is already on its own lines', () => {
    const pasted = `a\n${SQL}\nb`
    expect(applyEdit(pasted, fencePasted(pasted, 2, SQL))).toBe(`a\n\`\`\`\n${SQL}\n\`\`\`\nb`)
  })
})
