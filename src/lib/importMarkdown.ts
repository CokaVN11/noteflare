/**
 * Import Markdown from folders/files the user drops or picks.
 * Everything is read and parsed in the browser before the notes are uploaded.
 * Loaded on demand (ImportDropzone); what the app needs at once is in importFiles.ts.
 */
import { NOTE_COLORS, type NoteColor } from '../../shared/types'
import {
  isEnexPath,
  isImportMediaPath,
  isKeepPath,
  isMarkdownPath,
  isNoteId,
  isTextExportPath,
  isZipPath,
  MAX_EXPORT_BYTES,
  MD_EXT,
  type ParsedNote,
  type SourceFile,
} from './importFiles'
import { readZip } from './zip'

export * from './importFiles'

const MAX_LABEL = 40

/**
 * Replace each .zip with the importable files inside it ("Backup.zip/notes.json"). A zip over
 * MAX_EXPORT_BYTES is kept as is, so the caller counts it as too large.
 */
export async function expandZips(files: SourceFile[]): Promise<SourceFile[]> {
  const out: SourceFile[] = []
  for (const f of files) {
    if (!isZipPath(f.path) || f.file.size > MAX_EXPORT_BYTES) {
      out.push(f)
      continue
    }
    const want = (name: string) =>
      !isZipPath(name) &&
      (isMarkdownPath(name) || isKeepPath(name) || isEnexPath(name) || isTextExportPath(name, true) || isImportMediaPath(name))
    for (const e of await readZip(new Uint8Array(await f.file.arrayBuffer()), want, MAX_EXPORT_BYTES)) {
      const path = `${f.path}/${e.name}`
      out.push({ path, file: new File([e.data], path.split('/').pop()!, { lastModified: e.modifiedAt }) })
    }
  }
  return out
}

// ------------------------------------------------------------- parsing

/**
 * Turn a Markdown file into a note:
 * - YAML frontmatter: `title`, `tags`/`labels`, `reminder`, `color`, `pinned`, `archived`, `created`/`date`, `updated`/`modified` (the rest is dropped)
 * - title: frontmatter → first `# Heading` → file name
 * - labels: tags + the file's folder (relative to the dropped folder)
 */
export function parseMarkdown(path: string, raw: string, modifiedAt = Date.now()): ParsedNote {
  let text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const meta: Record<string, string | string[]> = {}

  const fm = text.match(/^---\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/)
  if (fm) {
    Object.assign(meta, parseFrontmatter(fm[1]))
    text = text.slice(fm[0].length)
  }

  let title = typeof meta.title === 'string' ? meta.title : ''
  if (!title) {
    const h1 = text.match(/^\s*#[ \t]+(.+?)[ \t#]*(?:\n|$)/)
    if (h1) {
      title = h1[1].trim()
      text = text.slice(h1[0].length)
    }
  }
  const segments = path.split('/')
  const fileName = segments[segments.length - 1]
  if (!title) title = fileName.replace(MD_EXT, '')

  const labels = new Set<string>()
  for (const key of ['tags', 'tag', 'labels']) {
    const v = meta[key]
    for (const t of Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : []) {
      const clean = t.replace(/^#/, '').trim()
      if (clean) labels.add(clean.slice(0, MAX_LABEL))
    }
  }
  // Drop the root (the dropped folder) and the file name; what is in between becomes a label.
  const folder = segments.slice(1, -1).join('/')
  if (folder) labels.add(folderLabel(folder))

  return {
    ...(isNoteId(meta.noteflare_id) ? { originalId: meta.noteflare_id } : {}),
    title: title.slice(0, 300),
    body: text.replace(/^\n+/, '').replace(/\s+$/, ''),
    color: NOTE_COLORS.includes(meta.color as NoteColor) ? (meta.color as NoteColor) : 'default',
    labels: [...labels],
    ...(metaDate(meta.reminder) ? { reminder: metaDate(meta.reminder) } : {}),
    pinned: isTrue(meta.pinned),
    archived: isTrue(meta.archived),
    // Our own export writes `created` / `updated`; other apps often write `date`.
    modifiedAt: metaDate(meta.updated) ?? metaDate(meta.modified) ?? modifiedAt,
    createdAt: metaDate(meta.created) ?? metaDate(meta.date),
    sourcePath: path,
  }
}

/** A folder path as a label. When it is too long, keep whole folder names from the end instead of cutting one in half. */
function folderLabel(folder: string): string {
  if (folder.length <= MAX_LABEL) return folder
  const parts = folder.split('/')
  let label = parts[parts.length - 1].slice(0, MAX_LABEL)
  for (let i = parts.length - 2; i >= 0 && `${parts[i]}/${label}`.length <= MAX_LABEL; i--) label = `${parts[i]}/${label}`
  return label
}

/** A frontmatter date (ISO or other `Date.parse` text) in ms, or undefined. */
function metaDate(v: string | string[] | undefined): number | undefined {
  const ts = typeof v === 'string' ? Date.parse(v.replace(/^["']|["']$/g, '')) : NaN
  return Number.isFinite(ts) ? ts : undefined
}

/** Minimal YAML: `key: value`, `key: [a, b]` and `- item` lists. */
function parseFrontmatter(src: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  let listKey: string | null = null
  for (const line of src.split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$|^-\s+(.*)$/)
    if (item && listKey) {
      const prev = out[listKey]
      out[listKey] = [...(Array.isArray(prev) ? prev : []), unquote(item[1] ?? item[2])]
      continue
    }
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const value = kv[2].trim()
    listKey = null
    if (!value) {
      listKey = key
      out[key] = []
    } else if (value.startsWith('[') && value.endsWith(']')) {
      out[key] = value.slice(1, -1).split(',').map(unquote).filter(Boolean)
    } else {
      out[key] = unquote(value)
    }
  }
  return out
}

/** Strip surrounding quotes; a double-quoted value may use JSON escapes (what the exporters write). */
function unquote(s: string): string {
  const v = s.trim()
  if (/^".*"$/.test(v)) {
    try {
      const parsed: unknown = JSON.parse(v)
      if (typeof parsed === 'string') return parsed
    } catch {
      /* not JSON: fall through and just drop the quotes */
    }
  }
  return v.replace(/^(['"])(.*)\1$/, '$2')
}
const isTrue = (v: unknown) => typeof v === 'string' && /^(true|yes|1)$/i.test(v)
