import { describe, expect, it } from 'vitest'
import { rowText } from '../src/lib/noteRow'

describe('rowText', () => {
  it('uses the title and the whole body as the preview', () => {
    expect(rowText({ title: 'Groceries', body: 'Milk\nEggs\n\nBread' })).toEqual({ title: 'Groceries', snippet: 'Milk Eggs Bread' })
  })

  it('takes the first line of the body as the title when there is none', () => {
    expect(rowText({ title: '', body: '# Plan\nStart on Monday\nShip on Friday' })).toEqual({ title: 'Plan', snippet: 'Start on Monday Ship on Friday' })
    expect(rowText({ title: '   ', body: 'Just one line' })).toEqual({ title: 'Just one line', snippet: '' })
  })

  it('strips Markdown markers', () => {
    const body = ['- [ ] call **Sam**', '- [x] _pay_ rent', '1. first', '> quoted `code`', '[the docs](https://example.com) and ![pic](/api/blobs/x)', '---', '```', 'let a = 1', '```'].join('\n')
    expect(rowText({ title: 'T', body }).snippet).toBe('call Sam pay rent first quoted code the docs and let a = 1')
  })

  it('shows the text of a note link, not its target', () => {
    expect(rowText({ title: '', body: 'See [Trip plan](#noteflare-note-3f2a9c10-0000-4000-8000-000000000001) later' })).toEqual({
      title: 'See Trip plan later',
      snippet: '',
    })
  })

  it('keeps underscores inside words', () => {
    expect(rowText({ title: '', body: 'snake_case_name here' }).title).toBe('snake_case_name here')
  })

  it('is empty for an empty note and for a body of only images', () => {
    expect(rowText({ title: '', body: '' })).toEqual({ title: '', snippet: '' })
    expect(rowText({ title: '', body: '![a](/api/blobs/x)\n' })).toEqual({ title: '', snippet: '' })
  })

  it('caps the preview length', () => {
    expect(rowText({ title: 'T', body: 'word '.repeat(200) }).snippet.length).toBeLessThanOrEqual(160)
  })
})
