import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as library from '@tanstack/highlight/languages'
import { ALIASES, fenceLanguages, highlightCode, loadedKey, loadLanguages, onLanguageLoaded } from '../src/lib/highlight'
import { NoteMarkdown } from '../src/components/NoteMarkdown'

describe('code highlighting', () => {
  it('shows code unhighlighted until its language is loaded, then marks its tokens', async () => {
    expect(highlightCode('fn main() {}', 'rust')).toBe('fn main() {}')
    let calls = 0
    const off = onLanguageLoaded(() => calls++)
    await loadLanguages(['rust'])
    off()
    expect(calls).toBe(1)
    expect(loadedKey(['go', 'rust'])).toBe('rust ')
    expect(highlightCode('fn main() {}', 'rust')).toContain('th-keyword')
    expect(highlightCode('fn main() {}', 'rs')).toContain('th-keyword')
  })
  it('marks tokens of a known language, including aliases', async () => {
    await loadLanguages(fenceLanguages('```ts\n```\n```bash\n```'))
    expect(highlightCode('const a = 1', 'ts')).toContain('th-keyword')
    expect(highlightCode('echo hi', 'bash')).toContain('th-command')
  })
  it('loads the languages a grammar embeds', async () => {
    await loadLanguages(['php'])
    expect(loadedKey(['css', 'html', 'js', 'php'])).toBe('css html js php ')
  })
  it('escapes code in an unknown language instead of rendering it', async () => {
    await loadLanguages(['nope'])
    expect(highlightCode('<script>alert(1)</script>', 'nope')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
  it('finds the languages of the fences in a note', () => {
    expect(fenceLanguages('no code')).toEqual([])
    expect(fenceLanguages('```TypeScript\nx\n```\n- item\n  ~~~py title\n  ~~~\n```nope\n```\n> ```sh\n> ```')).toEqual(['python', 'shell', 'ts'])
    expect(fenceLanguages('````md\n```go\n```\n````')).toEqual(['go', 'markdown'])
  })
  it('knows the same aliases as the library', () => {
    const definitions = library as unknown as Record<string, { name: string; aliases?: readonly string[] }>
    for (const name of fenceLanguages(Object.keys(definitions).map((n) => '```' + n).join('\n'))) {
      expect([...(ALIASES[name] ?? [])].sort(), name).toEqual([...(definitions[name].aliases ?? [])].sort())
    }
    expect(Object.keys(ALIASES).every((name) => definitions[name])).toBe(true)
  })
  it('is applied to fenced code blocks in a note', async () => {
    const source = '```js\nconst a = "<b>"\n```'
    await loadLanguages(fenceLanguages(source))
    const html = renderToStaticMarkup(createElement(NoteMarkdown, { source }))
    expect(html).toContain('th-keyword')
    expect(html).not.toContain('<b>')
  })
})
