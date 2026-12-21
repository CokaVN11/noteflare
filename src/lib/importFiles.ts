/**
 * The files of an import (dropped or picked) and the checks every import shares: what the app
 * needs at once. The parsers load on demand: importMarkdown.ts, importKeep.ts and the others.
 */
import { ATTACHMENT_TYPES } from '../../shared/types'
import type { NoteContent } from '../../shared/types'

export interface SourceFile {
  /** Relative path, e.g. "Vault/Work/plan.md". */
  path: string
  file: File
}

/** An image listed by the source note, still to be uploaded (Google Keep). */
export interface ImportImage {
  /** File name as the export lists it; the file sits next to the note's file. */
  name: string
  /** MIME type as the export states it. */
  type: string
}

export interface ParsedNote extends NoteContent {
  /** The id the note had in the Markdown file it was exported to, so a re-import keeps its links. */
  originalId?: string
  pinned: boolean
  archived: boolean
  /** Original last edit: orders the list and is shown until the note is edited. */
  modifiedAt: number
  /** Original creation date, when the source has one. */
  createdAt?: number
  sourcePath: string
  images?: ImportImage[]
}

export const isNoteId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)

export const MD_EXT = /\.(md|markdown|mdown|mkd)$/i
/** Tool/system folders common in Obsidian vaults, git repos… */
const SKIP_DIR = /^(\.git|\.obsidian|\.trash|\.github|node_modules|__MACOSX)$/i
export const MAX_IMPORT_CHARS = 350_000 // below the API's body limit (NOTE_LIMITS.body)
/** A whole-account export file (Evernote, Simplenote, Standard Notes) can hold thousands of notes. */
export const MAX_EXPORT_BYTES = 100 * 1024 * 1024

const inSkippedDir = (path: string) => path.split('/').some((seg) => SKIP_DIR.test(seg) || seg.startsWith('._'))

export const isMarkdownPath = (path: string) => MD_EXT.test(path) && !inSkippedDir(path)
/** Google Keep (Takeout) writes one .json file per note; see importKeep.ts. */
export const isKeepPath = (path: string) => /\.json$/i.test(path) && !inSkippedDir(path)
/** Evernote export (one file, many notes); see importEvernote.ts. */
export const isEnexPath = (path: string) => /\.enex$/i.test(path) && !inSkippedDir(path)
/**
 * A .txt that may hold a JSON export: Standard Notes names its decrypted backup
 * "Standard Notes Backup and Import File.txt". Inside a .zip every .txt is tried.
 */
export const isTextExportPath = (path: string, inZip = false) =>
  /\.txt$/i.test(path) && (inZip || /standard notes/i.test(path.split('/').pop()!)) && !inSkippedDir(path)
/** An export packed as a .zip (Standard Notes, Simplenote, Google Takeout…): unpacked in the browser. */
export const isZipPath = (path: string) => /\.zip$/i.test(path) && !inSkippedDir(path)
export const isImportMediaPath = (path: string) => /\.(png|jpe?g|gif|webp|avif)$/i.test(path) && !inSkippedDir(path)
export const isImportablePath = (path: string) =>
  isMarkdownPath(path) || isKeepPath(path) || isEnexPath(path) || isTextExportPath(path) || isZipPath(path) || isImportMediaPath(path)

// ------------------------------------------------------------- collecting files

/** Every importable file from a drop (folders are walked recursively). */
export async function filesFromDrop(dt: DataTransfer): Promise<SourceFile[]> {
  const entries = Array.from(dt.items)
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e)

  if (!entries.length) {
    return Array.from(dt.files)
      .map((file) => ({ path: file.name, file }))
      .filter((f) => isImportablePath(f.path))
  }
  const out: SourceFile[] = []
  for (const entry of entries) await walk(entry, out)
  return out.filter((f) => isImportablePath(f.path))
}

/** From <input type="file" webkitdirectory> or a multi-file picker. */
export function filesFromInput(list: FileList): SourceFile[] {
  return Array.from(list)
    .map((file) => ({ path: file.webkitRelativePath || file.name, file }))
    .filter((f) => isImportablePath(f.path))
}

async function walk(entry: FileSystemEntry, out: SourceFile[]): Promise<void> {
  const path = entry.fullPath.replace(/^\/+/, '')
  if (entry.isFile) {
    if (!isImportablePath(path)) return
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej))
    out.push({ path, file })
    return
  }
  if (!entry.isDirectory || SKIP_DIR.test(entry.name)) return
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  // readEntries returns batches (Chrome: up to 100); call until empty.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
    if (!batch.length) break
    for (const child of batch) await walk(child, out)
  }
}

// ------------------------------------------------------------- shared by the parsers

/** A usable date in ms, or undefined. */
export const validDate = (ts: number) => (Number.isFinite(ts) && ts > 0 ? ts : undefined)

/** Duplicate key: same title + body counts as already imported. */
const BLOB_IMAGE = /!\[([^\]]*)\]\(\/api\/blobs\/[0-9a-f-]{36}(?:#[^)\s]*)?\)/gi
/** The alt text an uploaded image gets from its file name (must match `uploadAttachment`). */
export const imageAlt = (fileName: string) => fileName.replace(/\.[^.]+$/, '').replace(/[[\]\n\r]/g, ' ').trim() || 'image'
const textOnly = (body: string) => body.replace(BLOB_IMAGE, '').trim()
const textKey = (n: Pick<NoteContent, 'title' | 'body'>) => `${n.title.trim()}\u0000${textOnly(n.body)}`
/** Duplicate key: same title + text + image names counts as already imported (blob ids differ per upload, so they are left out). */
type Keyed = Pick<NoteContent, 'title' | 'body'> & { images?: ImportImage[] }
/** Names of the note's attachment images: those in its body, then those still to upload (types the app can't show are never uploaded). */
const imageNames = (n: Keyed) => {
  const isSupported = (i: ImportImage) => !i.type || (ATTACHMENT_TYPES as readonly string[]).includes(i.type)
  return [...n.body.matchAll(BLOB_IMAGE)].map((m) => m[1]).concat((n.images ?? []).filter(isSupported).map((i) => imageAlt(i.name)))
}
export const dedupeKey = (n: Keyed) => {
  const names = imageNames(n)
  return names.length ? `${textKey(n)}\u0000${names.join('\u0000')}` : textKey(n)
}
/**
 * The parsed notes that are not already there (and not twice in `parsed`). A note that carries
 * its `originalId` is a duplicate when that id exists, whatever its text; others go by text.
 */
export function freshNotes(
  parsed: ParsedNote[],
  existing: Iterable<Pick<NoteContent, 'title' | 'body'> & { id?: string; trashedAt?: number | null }>,
): ParsedNote[] {
  const seen = new Set<string>()
  const knownIds = new Set<string>() // every id, trashed ones too: an import must not write over a note in the trash
  const byText = new Map<string, string[][]>() // image names of each existing note with that title and text
  for (const n of existing) {
    if (n.id) knownIds.add(n.id)
    if (n.trashedAt) continue // a note in the trash doesn't stop the same text being imported again
    seen.add(dedupeKey(n))
    const key = textKey(n)
    byText.set(key, [...(byText.get(key) ?? []), imageNames(n)])
  }
  return parsed.filter((p) => {
    const key = dedupeKey(p)
    if (p.originalId ? knownIds.has(p.originalId) : seen.has(key)) return false
    if (p.originalId) knownIds.add(p.originalId)
    if (p.images?.length) {
      // An earlier import that had to skip some or all of this note's images stored the note without them.
      const mine = new Set(imageNames(p))
      const hasText = !!(p.title.trim() || textOnly(p.body))
      const stored = byText.get(textKey(p)) ?? []
      if (stored.some((theirs) => (theirs.length > 0 || hasText) && theirs.every((name) => mine.has(name)))) return false
    }
    seen.add(key)
    return true
  })
}
