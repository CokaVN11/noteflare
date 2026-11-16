import { parseMarkdown } from '@tanstack/markdown'
import type { Note } from './noteModel'

const targetPattern = /^#noteflare-note-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

export function noteLinkId(href?: string) {
  return href?.match(targetPattern)?.[1]
}

export function noteLinkText(id: string, title: string) {
  const label = title.replace(/[\r\n]+/g, ' ').replace(/[\\\[\]`*_~<>!&]/g, '\\$&')
  return `[${label}](#noteflare-note-${id})`
}

type Tree = {
  type?: string
  href?: string
  value?: string
  children?: Tree[]
  items?: Tree[]
  header?: Tree[]
  rows?: Tree[][]
}

function inlineText(node: Tree): string {
  return node.children?.map(inlineText).join('') ?? node.value ?? ''
}

export function readNoteLinks(body: string) {
  const links = new Map<string, string>()
  if (!body.includes('#noteflare-note-')) return links

  function visit(node: Tree, block?: Tree) {
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') block = node
    if (node.type === 'link') {
      const id = noteLinkId(node.href)
      if (id && !links.has(id)) {
        const excerpt = inlineText(block ?? node).replace(/\s+/g, ' ').trim()
        links.set(id, excerpt.length > 140 ? excerpt.slice(0, 139) + '…' : excerpt)
      }
    }
    node.children?.forEach((child) => visit(child, block))
    node.items?.forEach((item) => visit(item))
    node.header?.forEach((cell) => visit(cell))
    node.rows?.forEach((row) => row.forEach((cell) => visit(cell)))
  }

  visit(parseMarkdown(body))
  return links
}

export function indexNoteLinks(notes: Note[]) {
  const live = new Map(notes.filter((note) => !note.trashedAt).map((note) => [note.id, note]))
  const outgoing = new Map<string, Set<string>>()
  const incoming = new Map<string, Map<string, string>>()
  for (const note of live.values()) {
    for (const [id, excerpt] of readNoteLinks(note.body)) {
      if (id === note.id || !live.has(id)) continue
      if (!outgoing.has(note.id)) outgoing.set(note.id, new Set())
      outgoing.get(note.id)!.add(id)
      if (!incoming.has(id)) incoming.set(id, new Map())
      incoming.get(id)!.set(note.id, excerpt)
    }
  }
  return { live, outgoing, incoming }
}
