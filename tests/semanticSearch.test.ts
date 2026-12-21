import { describe, expect, it } from 'vitest'
import { inView } from '../src/lib/folders'
import { relatedNotes } from '../src/lib/semanticSearch'

const n = (id: string, patch: Partial<{ trashedAt: number | null; archived: boolean; labels: string[] }> = {}) => ({ id, trashedAt: null, archived: false, labels: [] as string[], ...patch })

describe('relatedNotes', () => {
  const all = [n('a'), n('b'), n('c', { archived: true }), n('d', { labels: ['work'] }), n('e')]
  const byId = new Map(all.map((x) => [x.id, x]))
  const inAll = (x: (typeof all)[number]) => inView({ kind: 'notes' }, x)

  it('lists semantic hits after the text matches, best score first, without repeating a shown note', () => {
    const hits = [{ id: 'e', score: 0.6 }, { id: 'a', score: 0.9 }, { id: 'b', score: 0.7 }]
    expect(relatedNotes(hits, [all[0]], byId, inAll).map((x) => x.id)).toEqual(['b', 'e'])
  })

  it('keeps to the open folder: no archived, trashed or other-label notes leak in', () => {
    const hits = [{ id: 'c', score: 0.9 }, { id: 'd', score: 0.8 }, { id: 'b', score: 0.7 }]
    expect(relatedNotes(hits, [], byId, inAll).map((x) => x.id)).toEqual(['d', 'b'])
    expect(relatedNotes(hits, [], byId, (x) => inView({ kind: 'archive' }, x)).map((x) => x.id)).toEqual(['c'])
    expect(relatedNotes(hits, [], byId, (x) => inView({ kind: 'label', label: 'work' }, x)).map((x) => x.id)).toEqual(['d'])
  })

  it('skips ids this device does not have yet, and repeated ids', () => {
    const hits = [{ id: 'zzz', score: 0.9 }, { id: 'b', score: 0.8 }, { id: 'b', score: 0.8 }]
    expect(relatedNotes(hits, [], byId, inAll).map((x) => x.id)).toEqual(['b'])
  })
})
