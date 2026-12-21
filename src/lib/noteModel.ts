import type { NoteContent, NoteRecord } from '../../shared/types'

/** A note. `version` is the server version (0 = never saved). */
export type Note = NoteRecord

export type NotePatch = Partial<Omit<Note, 'id' | 'version' | 'createdAt' | 'updatedAt'>>

/** A new note with the same content (new id, not pinned, not trashed, first in its section). */
export function copyNote(n: Note): Note {
  return { ...emptyNote(), title: n.title, body: n.body, color: n.color, labels: [...n.labels], archived: n.archived, ...(n.extra && { extra: n.extra }) }
}

/**
 * What "Copy text" puts on the clipboard: the title, a blank line, then the Markdown body
 * as typed. Only blank lines around the body go; the first line keeps its indentation.
 */
export function noteText(n: Pick<Note, 'title' | 'body'>): string {
  return [n.title.trim(), n.body.replace(/^(?:[ \t]*\n)+/, '').trimEnd()].filter(Boolean).join('\n\n')
}

export function emptyNote(): Note {
  const now = Date.now()
  return {
    id: crypto.randomUUID(),
    title: '',
    body: '',
    color: 'default',
    labels: [],
    pinned: false,
    archived: false,
    trashedAt: null,
    position: now,
    version: 0,
    createdAt: now,
    updatedAt: now,
  }
}

export function isEmptyNote(n: Pick<Note, 'title' | 'body'>) {
  return !n.title.trim() && !n.body.trim()
}

/** True when what the note says changed (not its pin, place or trash state). */
export function contentChanged(a: NoteContent, b: NoteContent) {
  return (
    a.title !== b.title ||
    a.body !== b.body ||
    a.color !== b.color ||
    a.labels.join('\u0000') !== b.labels.join('\u0000') ||
    a.reminder !== b.reminder
  )
}

/** True when two notes would look identical to the user. */
export function sameContent(a: Note, b: Note) {
  return (
    a.title === b.title &&
    a.body === b.body &&
    a.color === b.color &&
    a.labels.join('\u0000') === b.labels.join('\u0000') &&
    a.reminder === b.reminder &&
    JSON.stringify(a.extra) === JSON.stringify(b.extra) &&
    a.pinned === b.pinned &&
    a.archived === b.archived &&
    !!a.trashedAt === !!b.trashedAt
  )
}

/** Toggle the `index`-th task checkbox in Markdown (ignoring fenced code). */
export function toggleTask(body: string, index: number): string {
  const lines = body.split('\n')
  let fence: string | null = null
  let seen = 0
  for (let i = 0; i < lines.length; i++) {
    const fenceMatch = lines[i].match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0]
      else if (fenceMatch[1][0] === fence) fence = null
      continue
    }
    if (fence) continue
    const m = lines[i].match(/^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/)
    if (!m) continue
    if (seen++ === index) {
      const mark = m[2] === ' ' ? 'x' : ' '
      lines[i] = `${m[1]}[${mark}]${lines[i].slice(m[0].length)}`
      return lines.join('\n')
    }
  }
  return body
}
