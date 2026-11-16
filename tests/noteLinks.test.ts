import { describe, expect, it } from 'vitest'
import { indexNoteLinks, noteLinkText, readNoteLinks } from '../src/lib/noteLinks'
import { emptyNote } from '../src/lib/noteModel'

describe('note links', () => {
  it('reads rendered Markdown links and ignores examples in code and images', () => {
    const target = emptyNote()
    const link = noteLinkText(target.id, 'A [draft] *note*')
    expect([...readNoteLinks('Before ' + link + ' after')]).toEqual([[target.id, 'Before A [draft] *note* after']])
    expect(readNoteLinks('\x60\x60\x60md\n' + link + '\n\x60\x60\x60\n\n\x60' + link + '\x60\n\n!' + link).size).toBe(0)
  })

  it('indexes a link once, survives renaming, and hides trashed and missing targets', () => {
    const target = { ...emptyNote(), title: 'Old title' }
    const missing = emptyNote()
    const source = { ...emptyNote(), body: [target, target, missing].map((n) => noteLinkText(n.id, n.title || 'Untitled')).join(' ') }
    const renamed = { ...target, title: 'New title' }
    const graph = indexNoteLinks([source, renamed])
    expect([...graph.outgoing.get(source.id)!]).toEqual([target.id])
    expect([...graph.incoming.get(target.id)!.keys()]).toEqual([source.id])
    expect(graph.live.get(target.id)?.title).toBe('New title')
    expect(indexNoteLinks([source, { ...renamed, trashedAt: 1 }]).outgoing.size).toBe(0)
  })
})
