/**
 * Text search that ignores case and accents: "ghi chu" finds "ghi chú", "d" finds "đ".
 * Used by the web app, the SDK and the CLI, so a search means the same everywhere.
 */

/** Combining accents (U+0300–U+036F). Other marks stay: in Japanese or Hindi they change the letter. */
const ACCENTS = /[\u0300-\u036f]/g
/** Letters with a stroke have no accent to strip; map them to their base letter. */
const STROKES: Record<string, string> = { đ: 'd', ø: 'o', ł: 'l', ı: 'i', ς: 'σ' }
const STROKE = /[đøłıς]/g

/** The form text is compared in: lower case, no accents. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(ACCENTS, '')
    .replace(STROKE, (c) => STROKES[c])
}

/** The words of a query, folded, without repeats. A note matches when it has all of them, in any order. */
export function searchTerms(query: string): string[] {
  return [...new Set(foldText(query).split(/\s+/).filter(Boolean))]
}

export interface Searchable {
  title: string
  body: string
  labels: readonly string[]
}

// A note object is never edited in place (a change makes a new object), so its folded
// text is computed once per version, not once per keystroke.
const folded = new WeakMap<Searchable, string>()

/** True when the note's title, body or labels contain every term (from `searchTerms`). */
export function noteMatches(note: Searchable, terms: readonly string[]): boolean {
  if (!terms.length) return true
  let text = folded.get(note)
  if (text === undefined) {
    text = foldText(`${note.title}\n${note.body}\n${note.labels.join('\n')}`)
    folded.set(note, text)
  }
  return terms.every((term) => text.includes(term))
}
