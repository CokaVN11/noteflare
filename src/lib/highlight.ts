/**
 * Syntax highlighting for fenced code blocks, with TanStack Highlight.
 * Only the languages listed here are supported; anything else renders as plain escaped text.
 * A grammar is fetched the first time a note on screen uses it (`NoteMarkdown`), and the code
 * shows unhighlighted until it arrives. Token colors are the `--th-*` variables in index.css.
 */
import { createHighlighter, type LanguageDefinition } from '@tanstack/highlight/core'
import { createTanStackMarkdownHighlighter } from '@tanstack/highlight/markdown'

const LOADERS: Record<string, () => Promise<LanguageDefinition>> = {
  c: () => import('@tanstack/highlight/languages/c').then((m) => m.c),
  cpp: () => import('@tanstack/highlight/languages/cpp').then((m) => m.cpp),
  csharp: () => import('@tanstack/highlight/languages/csharp').then((m) => m.csharp),
  css: () => import('@tanstack/highlight/languages/css').then((m) => m.css),
  diff: () => import('@tanstack/highlight/languages/diff').then((m) => m.diff),
  dockerfile: () => import('@tanstack/highlight/languages/dockerfile').then((m) => m.dockerfile),
  go: () => import('@tanstack/highlight/languages/go').then((m) => m.go),
  html: () => import('@tanstack/highlight/languages/html').then((m) => m.html),
  ini: () => import('@tanstack/highlight/languages/ini').then((m) => m.ini),
  java: () => import('@tanstack/highlight/languages/java').then((m) => m.java),
  js: () => import('@tanstack/highlight/languages/js').then((m) => m.js),
  json: () => import('@tanstack/highlight/languages/json').then((m) => m.json),
  jsx: () => import('@tanstack/highlight/languages/jsx').then((m) => m.jsx),
  kotlin: () => import('@tanstack/highlight/languages/kotlin').then((m) => m.kotlin),
  markdown: () => import('@tanstack/highlight/languages/markdown').then((m) => m.markdown),
  php: () => import('@tanstack/highlight/languages/php').then((m) => m.php),
  python: () => import('@tanstack/highlight/languages/python').then((m) => m.python),
  ruby: () => import('@tanstack/highlight/languages/ruby').then((m) => m.ruby),
  rust: () => import('@tanstack/highlight/languages/rust').then((m) => m.rust),
  shell: () => import('@tanstack/highlight/languages/shell').then((m) => m.shell),
  sql: () => import('@tanstack/highlight/languages/sql').then((m) => m.sql),
  swift: () => import('@tanstack/highlight/languages/swift').then((m) => m.swift),
  toml: () => import('@tanstack/highlight/languages/toml').then((m) => m.toml),
  ts: () => import('@tanstack/highlight/languages/ts').then((m) => m.ts),
  tsx: () => import('@tanstack/highlight/languages/tsx').then((m) => m.tsx),
  yaml: () => import('@tanstack/highlight/languages/yaml').then((m) => m.yaml),
}

/** The names a fence may use for each language: the same as the library's own aliases (tested). */
export const ALIASES: Record<string, readonly string[]> = {
  c: ['h'],
  cpp: ['c++', 'cc', 'cxx', 'hpp', 'hxx'],
  csharp: ['c#', 'cs'],
  diff: ['patch'],
  dockerfile: ['docker'],
  go: ['golang'],
  html: ['htm', 'xml', 'angular-html'],
  ini: ['cfg'],
  js: ['javascript', 'mjs', 'cjs', 'js-vue'],
  json: ['jsonc', 'json5', 'jsonl'],
  kotlin: ['kt', 'kts'],
  markdown: ['md'],
  python: ['py'],
  ruby: ['rb'],
  rust: ['rs'],
  shell: ['bash', 'sh', 'zsh', 'cmd', 'console'],
  ts: ['typescript', 'angular-ts'],
  yaml: ['yml'],
}

/** Languages a grammar highlights inside itself: loaded with it. */
const EMBEDS: Record<string, readonly string[]> = {
  html: ['css', 'js', 'ts'],
  php: ['html', 'css', 'js', 'ts'],
}

const NAMES = new Map<string, string>()
for (const name of Object.keys(LOADERS)) {
  NAMES.set(name, name)
  for (const alias of ALIASES[name] ?? []) NAMES.set(alias, name)
}

const loaded = new Map<string, LanguageDefinition>()
const loading = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
let render = createTanStackMarkdownHighlighter(createHighlighter({ languages: [] }))

/** Returns escaped token markup for the inside of a `<pre><code>` block. */
export function highlightCode(...args: Parameters<typeof render>): string {
  return render(...args)
}

const FENCE = /^(?:[-*+>]|\d+[.)]|[ \t])*(?:`{3,}|~{3,})[ \t]*([^\s`{,]+)/gm

/**
 * The supported languages of the fenced code blocks in `source`, sorted. Fences inside another
 * block count too (a Markdown block highlights the code it quotes).
 */
export function fenceLanguages(source: string): string[] {
  if (!source.includes('```') && !source.includes('~~~')) return []
  const found = new Set<string>()
  for (const match of source.matchAll(FENCE)) {
    const name = NAMES.get(match[1].toLowerCase())
    if (name) found.add(name)
  }
  return [...found].sort()
}

/** Which of `languages` are ready, as one string: changes when another of them arrives. */
export function loadedKey(languages: readonly string[]): string {
  let key = ''
  for (const name of languages) if (loaded.has(name)) key += `${name} `
  return key
}

/** Calls `listener` each time a grammar arrives. Returns the cleanup. */
export function onLanguageLoaded(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function load(name: string): Promise<void> {
  let pending = loading.get(name)
  if (!pending) {
    pending = LOADERS[name]().then(
      (definition) => {
        loaded.set(name, definition)
      },
      () => {
        loading.delete(name) // offline before the grammar was cached: the next note that asks tries again
      },
    )
    loading.set(name, pending)
  }
  return pending
}

/** Fetches the grammars of `languages` (names from `fenceLanguages`) and what they embed. */
export async function loadLanguages(languages: readonly string[]): Promise<void> {
  const names = new Set(languages.flatMap((name) => (LOADERS[name] ? [name, ...(EMBEDS[name] ?? [])] : [])))
  const before = loaded.size
  await Promise.all([...names].filter((name) => !loaded.has(name)).map(load))
  if (loaded.size === before) return
  render = createTanStackMarkdownHighlighter(createHighlighter({ languages: [...loaded.values()] }))
  for (const listener of [...listeners]) listener()
}
