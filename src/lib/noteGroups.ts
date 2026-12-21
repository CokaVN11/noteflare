/**
 * Groups notes the way the iPhone Notes list does: Pinned, Today, Yesterday,
 * Previous 7 Days, Previous 30 Days, then one section per month of this year,
 * then one per earlier year. Pure: callers pass the clock and the time zone.
 */

export type SectionKey =
  | { kind: 'pinned' }
  | { kind: 'today' }
  | { kind: 'yesterday' }
  | { kind: 'prev7' }
  | { kind: 'prev30' }
  /** `month` is 0-11, like Date#getMonth. */
  | { kind: 'month'; year: number; month: number }
  | { kind: 'year'; year: number }

export interface NoteSection<T> {
  /** Stable React key. */
  id: string
  key: SectionKey
  notes: T[]
}

interface Dated {
  pinned: boolean
  updatedAt: number
}

/** Calendar date in `timeZone` (default: this device's), not an offset in milliseconds, so DST days still count as one day. */
function civilDates(timeZone?: string) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
  return (ms: number) => {
    const part = Object.fromEntries(fmt.formatToParts(ms).map((p) => [p.type, Number(p.value)]))
    return { year: part.year, month: part.month - 1, day: Math.round(Date.UTC(part.year, part.month - 1, part.day) / 86_400_000) }
  }
}

/** Whole calendar days between `ts` and `now`; 0 is today. Future timestamps (clock skew) count as today. */
export function daysAgo(ts: number, now: number, timeZone?: string): number {
  const civil = civilDates(timeZone)
  return Math.max(0, civil(now).day - civil(ts).day)
}

export function groupNotes<T extends Dated>(
  notes: readonly T[],
  now: number,
  { timeZone, pinned = true }: { timeZone?: string; pinned?: boolean } = {},
): NoteSection<T>[] {
  const civil = civilDates(timeZone)
  const today = civil(now)
  const sections: NoteSection<T>[] = []
  const byId = new Map<string, NoteSection<T>>()
  const put = (id: string, key: SectionKey, note: T) => {
    let section = byId.get(id)
    if (!section) {
      section = { id, key, notes: [] }
      byId.set(id, section)
      sections.push(section)
    }
    section.notes.push(note)
  }

  // Newest first, so the date sections appear in order without a second sort.
  for (const note of [...notes].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (pinned && note.pinned) {
      put('pinned', { kind: 'pinned' }, note)
      continue
    }
    const at = civil(note.updatedAt)
    const days = Math.max(0, today.day - at.day)
    if (days === 0) put('today', { kind: 'today' }, note)
    else if (days === 1) put('yesterday', { kind: 'yesterday' }, note)
    else if (days <= 7) put('prev7', { kind: 'prev7' }, note)
    else if (days <= 30) put('prev30', { kind: 'prev30' }, note)
    else if (at.year === today.year) put(`m-${at.year}-${at.month}`, { kind: 'month', year: at.year, month: at.month }, note)
    else put(`y-${at.year}`, { kind: 'year', year: at.year }, note)
  }
  // Notes were visited by date, so a pinned note older than the rest created its section last.
  const pin = byId.get('pinned')
  return pin ? [pin, ...sections.filter((s) => s !== pin)] : sections
}
