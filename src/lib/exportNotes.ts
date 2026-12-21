/**
 * Getting notes out of NoteFlare as Markdown: readable files with frontmatter
 * that the importer reads back.
 */
import { noteDates } from '../../shared/types'
import type { Note } from './noteModel'
import type { ZipEntry } from './zip'

const ATTACHMENT_URL = /\/api\/blobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#[\w=&.-]*)?/gi

// ---------------------------------------------------------------- Markdown

/** Markdown with YAML frontmatter; the same format the CLI's `export` writes. */
export function toMarkdownFile(n: Note): string {
  const lines = ['---', `title: ${JSON.stringify(n.title)}`, `noteflare_id: ${n.id}`]
  if (n.labels.length) lines.push(`tags: [${n.labels.map((l) => JSON.stringify(l)).join(', ')}]`)
  if (n.reminder) lines.push(`reminder: ${new Date(n.reminder).toISOString()}`)
  if (n.color !== 'default') lines.push(`color: ${n.color}`)
  if (n.pinned) lines.push('pinned: true')
  if (n.archived) lines.push('archived: true')
  const { createdAt, updatedAt } = noteDates(n)
  lines.push(`created: ${new Date(createdAt).toISOString()}`, `updated: ${new Date(updatedAt).toISOString()}`, '---', '', n.body, '')
  return lines.join('\n')
}

const firstLine = (s: string) =>
  s
    .split('\n')
    .find((l) => l.trim())
    ?.replace(/^[#>\-*\s[\]x]+/, '')
    .slice(0, 60) ?? ''
const safeName = (s: string) =>
  s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '') // all leading dots and spaces: no "..", so a label can't climb out of the export folder
    .trim()
    .slice(0, 100) || 'note'

/**
 * One .md file per note that is not in the trash, with unique names. A label like "work/q4"
 * becomes a folder. `attachments` maps an attachment id to its file name in `<root>/attachments/`;
 * links to those are rewritten to relative paths so the images show in any Markdown viewer.
 */
export function markdownEntries(notes: Note[], root = 'NoteFlare', attachments?: ReadonlyMap<string, string>): ZipEntry[] {
  const enc = new TextEncoder()
  const used = new Set<string>()
  return notes
    .filter((n) => !n.trashedAt)
    .map((n) => {
      const folder = [root, ...(n.labels.find((l) => l.includes('/'))?.split('/').map(safeName) ?? [])].join('/')
      const base = safeName(n.title || firstLine(n.body) || n.id.slice(0, 8))
      let name = base
      for (let i = 2; used.has(`${folder}/${name}`.toLowerCase()); i++) name = `${base} (${i})`
      used.add(`${folder}/${name}`.toLowerCase())
      const up = '../'.repeat(folder.split('/').length - 1)
      const body = attachments
        ? n.body.replace(ATTACHMENT_URL, (url, id: string) => {
            const file = attachments.get(id.toLowerCase())
            return file ? `${up}attachments/${file}` : url
          })
        : n.body
      return { name: `${folder}/${name}.md`, data: enc.encode(toMarkdownFile({ ...n, body })), modifiedAt: noteDates(n).updatedAt }
    })
}

// ---------------------------------------------------------------- download

export function downloadFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export const exportStamp = (d = new Date()) => d.toISOString().slice(0, 10)
