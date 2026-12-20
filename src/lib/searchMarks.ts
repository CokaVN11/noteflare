import { findMatches } from './search'

/**
 * Marks search matches on the page with the CSS Custom Highlight API
 * (`::highlight(search)` in index.css): the matches are ranges over the existing
 * text, so nothing in the rendered note changes — Markdown, checklists and React's
 * own nodes stay as they are. A browser without the API shows no marks.
 */
const NAME = 'search'

function registry(): Highlight | undefined {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return undefined
  let all = CSS.highlights.get(NAME)
  if (!all) CSS.highlights.set(NAME, (all = new Highlight()))
  return all
}

/** Mark every match of the terms in the text under `roots`. `clear()` removes these marks again. */
export function markMatches(roots: Iterable<Element>, terms: readonly string[]): { ranges: Range[]; clear: () => void } {
  const ranges: Range[] = []
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const [start, end] of findMatches(node.nodeValue ?? '', terms)) {
        const range = document.createRange()
        range.setStart(node, start)
        range.setEnd(node, end)
        ranges.push(range)
      }
    }
  }
  const all = registry()
  for (const range of ranges) all?.add(range)
  return { ranges, clear: () => ranges.forEach((range) => all?.delete(range)) }
}

/** The part of a clipped box that is shown at full strength (the rest fades out). */
const CLEAR_PART = 0.78
/** Space kept above the match, about one line. */
const LEAD = 28

/**
 * How far a clipped box has to scroll to show its first match: 0 when the match is
 * already visible, when there is none, or when the box is not laid out (off-screen card).
 */
export function hiddenMatchTop(box: HTMLElement, ranges: readonly Range[]): number {
  const first = ranges.find((range) => box.contains(range.startContainer))
  if (!first) return 0
  const rect = first.getBoundingClientRect()
  if (!rect.width && !rect.height) return 0
  const top = rect.top - box.getBoundingClientRect().top + box.scrollTop
  if (top + rect.height <= box.clientHeight * CLEAR_PART) return 0
  return Math.max(0, Math.min(top - LEAD, box.scrollHeight - box.clientHeight))
}
