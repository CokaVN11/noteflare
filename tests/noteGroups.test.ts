import { describe, expect, it } from 'vitest'
import { daysAgo, groupNotes, type NoteSection } from '../src/lib/noteGroups'

const at = (iso: string) => Date.parse(iso)
const note = (id: string, iso: string, pinned = false) => ({ id, updatedAt: at(iso), pinned })
const ids = (s: NoteSection<{ id: string }>) => s.notes.map((n) => n.id)
const layout = (sections: NoteSection<{ id: string }>[]) => sections.map((s) => `${s.id}:${ids(s).join(',')}`)

// Sunday 20 December 2026, noon UTC.
const NOW = at('2026-12-20T12:00:00Z')

describe('groupNotes', () => {
  it('returns no sections for no notes', () => {
    expect(groupNotes([], NOW, { timeZone: 'UTC' })).toEqual([])
  })

  it('fills the iOS sections in order, newest first inside each', () => {
    const notes = [
      note('year', '2025-12-31T10:00:00Z'),
      note('month', '2026-02-03T10:00:00Z'),
      note('prev30', '2026-11-20T10:00:00Z'),
      note('prev7', '2026-12-13T10:00:00Z'),
      note('yesterday', '2026-12-19T23:59:00Z'),
      note('today-early', '2026-12-20T00:05:00Z'),
      note('today-late', '2026-12-20T09:00:00Z'),
      note('pinned-old', '2024-01-01T00:00:00Z', true),
    ]
    const sections = groupNotes(notes, NOW, { timeZone: 'UTC' })
    expect(sections.map((s) => s.key)).toEqual([
      { kind: 'pinned' },
      { kind: 'today' },
      { kind: 'yesterday' },
      { kind: 'prev7' },
      { kind: 'prev30' },
      { kind: 'month', year: 2026, month: 1 },
      { kind: 'year', year: 2025 },
    ])
    expect(layout(sections)).toEqual([
      'pinned:pinned-old',
      'today:today-late,today-early',
      'yesterday:yesterday',
      'prev7:prev7',
      'prev30:prev30',
      'm-2026-1:month',
      'y-2025:year',
    ])
  })

  it('puts the day boundaries on the right side', () => {
    const sections = groupNotes(
      [
        note('d7', '2026-12-13T00:00:00Z'), // 7 days ago: last bucket of "Previous 7 Days"
        note('d8', '2026-12-12T23:59:00Z'), // 8 days ago
        note('d30', '2026-11-20T00:00:00Z'), // 30 days ago
        note('d31', '2026-11-19T23:59:00Z'), // 31 days ago: a month section
      ],
      NOW,
      { timeZone: 'UTC' },
    )
    expect(layout(sections)).toEqual(['prev7:d7', 'prev30:d8,d30', 'm-2026-10:d31'])
  })

  it('leaves pinned notes in their date section when the pinned section is off (trash)', () => {
    const sections = groupNotes([note('a', '2026-12-20T09:00:00Z', true)], NOW, { timeZone: 'UTC', pinned: false })
    expect(layout(sections)).toEqual(['today:a'])
  })

  it('counts calendar days, not 24-hour spans, across a DST change', () => {
    // New York left daylight time on 2026-11-01, so that day had 25 hours.
    const nyNow = at('2026-11-02T04:30:00Z') // Sunday 1 Nov, 23:30 EST
    const sameDay = note('same-day', '2026-11-01T04:10:00Z') // Sunday 1 Nov, 00:10 EDT: 24h20m earlier
    const lastNight = note('last-night', '2026-11-01T03:50:00Z') // Saturday 31 Oct, 23:50 EDT
    expect(layout(groupNotes([sameDay, lastNight], nyNow, { timeZone: 'America/New_York' }))).toEqual(['today:same-day', 'yesterday:last-night'])
    // The same instants read differently in UTC, so the zone really is what decides.
    expect(layout(groupNotes([sameDay, lastNight], nyNow, { timeZone: 'UTC' }))).toEqual(['yesterday:same-day,last-night'])
  })

  it('uses the given time zone for midnight', () => {
    // 23:30 on the 20th in Ho Chi Minh City is still the 20th in UTC when the clock reads 03:00 on the 21st there.
    const hcmNow = at('2026-12-20T20:00:00Z') // 21 Dec, 03:00 in UTC+7; 20 Dec, 20:00 in UTC
    const n = note('late', '2026-12-20T16:30:00Z')
    expect(layout(groupNotes([n], hcmNow, { timeZone: 'Asia/Ho_Chi_Minh' }))).toEqual(['yesterday:late'])
    expect(layout(groupNotes([n], hcmNow, { timeZone: 'UTC' }))).toEqual(['today:late'])
  })

  it('moves to year sections across New Year', () => {
    const janNow = at('2026-01-02T12:00:00Z')
    const sections = groupNotes([note('nye', '2025-12-31T23:00:00Z'), note('autumn', '2025-11-30T10:00:00Z')], janNow, { timeZone: 'UTC' })
    expect(layout(sections)).toEqual(['prev7:nye', 'y-2025:autumn'])
  })

  it('treats a note dated in the future as today', () => {
    expect(layout(groupNotes([note('ahead', '2026-12-25T00:00:00Z')], NOW, { timeZone: 'UTC' }))).toEqual(['today:ahead'])
  })

  it('does not modify its input', () => {
    const notes = [note('a', '2026-12-19T00:00:00Z'), note('b', '2026-12-20T00:00:00Z')]
    groupNotes(notes, NOW, { timeZone: 'UTC' })
    expect(notes.map((n) => n.id)).toEqual(['a', 'b'])
  })
})

describe('daysAgo', () => {
  it('counts calendar days in the zone', () => {
    expect(daysAgo(at('2026-12-20T00:01:00Z'), NOW, 'UTC')).toBe(0)
    expect(daysAgo(at('2026-12-19T23:59:00Z'), NOW, 'UTC')).toBe(1)
    expect(daysAgo(at('2026-12-14T12:00:00Z'), NOW, 'UTC')).toBe(6)
    expect(daysAgo(at('2026-12-25T12:00:00Z'), NOW, 'UTC')).toBe(0)
  })
})
