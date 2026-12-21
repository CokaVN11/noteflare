import { describe, expect, it } from 'vitest'
import { markdownEntries, toMarkdownFile } from '../src/lib/exportNotes'
import { parseMarkdown } from '../src/lib/importMarkdown'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { crc32, makeZip } from '../src/lib/zip'

const note = (patch: Partial<Note>): Note => ({ ...emptyNote(), ...patch })
const text = (b: Uint8Array) => new TextDecoder().decode(b)

describe('Markdown export', () => {
  it('writes frontmatter the importer reads back unchanged', () => {
    const reminder = 1_700_000_000_000
    const n = note({ title: 'Kế hoạch: "Q4"', body: '- [ ] one\n\n```js\nx\n```', labels: ['work', 'q4'], color: 'sky', pinned: true, reminder })
    const md = toMarkdownFile(n)
    expect(md).toContain(`reminder: ${new Date(reminder).toISOString()}`)
    const back = parseMarkdown('NoteFlare/x.md', md)
    expect(back).toMatchObject({ title: n.title, body: n.body, labels: n.labels, color: 'sky', pinned: true, archived: false, reminder })
  })

  it('skips the trash, makes names unique and safe, and turns a slash label into folders', () => {
    const files = markdownEntries([
      note({ title: 'Same' }),
      note({ title: 'same' }),
      note({ title: 'a/b:c' }),
      note({ title: '', body: '# First line\nmore' }),
      note({ title: 'Deep', labels: ['work/q4'] }),
      note({ title: 'Gone', trashedAt: 1 }),
    ]).map((f) => f.name)
    expect(files).toEqual(['NoteFlare/Same.md', 'NoteFlare/same (2).md', 'NoteFlare/a-b-c.md', 'NoteFlare/First line.md', 'NoteFlare/work/q4/Deep.md'])
  })

  it('never puts ".." in a zip path, whatever the label', () => {
    const files = markdownEntries(
      ['../../x', 'a/ ../ ../x', 'a/.. /b', '//etc', ' ../.ssh/', '... ../x', '. . ./x'].map((l, i) => note({ title: `T${i}`, labels: [l] })),
    ).map((f) => f.name)
    for (const f of files) {
      expect(f.startsWith('NoteFlare/')).toBe(true)
      expect(f.split('/')).not.toContain('..')
      expect(f.split('/').some((p) => p.startsWith('.'))).toBe(false)
    }
  })
})

describe('makeZip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('writes a readable stored archive with UTF-8 names', () => {
    const data = new TextEncoder().encode('xin chào')
    const zip = makeZip([{ name: 'NoteFlare/Ghi chú.md', data, modifiedAt: Date.UTC(2026, 0, 2) }])
    const view = new DataView(zip.buffer)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    const nameLen = view.getUint16(26, true)
    expect(text(zip.subarray(30, 30 + nameLen))).toBe('NoteFlare/Ghi chú.md')
    expect(text(zip.subarray(30 + nameLen, 30 + nameLen + data.length))).toBe('xin chào')
    // End of central directory: one entry, pointing at the central header.
    const eocd = zip.length - 22
    expect(view.getUint32(eocd, true)).toBe(0x06054b50)
    expect(view.getUint16(eocd + 10, true)).toBe(1)
    expect(view.getUint32(view.getUint32(eocd + 16, true), true)).toBe(0x02014b50)
  })
})
