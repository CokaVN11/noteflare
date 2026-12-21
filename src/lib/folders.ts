/**
 * A folder in the list: All Notes, a label, the archive or the trash, the notes with a
 * reminder, or the library of images and files (which lists attachments, not notes).
 */
export type View = { kind: 'notes' } | { kind: 'archive' } | { kind: 'trash' } | { kind: 'label'; label: string } | { kind: 'reminders' } | { kind: 'images' }

export const ALL_NOTES: View = { kind: 'notes' }

export const sameView = (a: View, b: View) => a.kind === b.kind && (a.kind !== 'label' || a.label === (b as typeof a).label)

/** Whether a note belongs in a folder's list. */
export function inView(view: View, n: { trashedAt: number | null; archived: boolean; labels: string[]; reminder?: number | null }): boolean {
  switch (view.kind) {
    case 'notes': return !n.trashedAt && !n.archived
    case 'archive': return !n.trashedAt && n.archived
    case 'trash': return !!n.trashedAt
    case 'label': return !n.trashedAt && n.labels.includes(view.label)
    case 'reminders': return !n.trashedAt && typeof n.reminder === 'number'
    case 'images': return false
  }
}
