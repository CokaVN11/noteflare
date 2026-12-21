/**
 * What a list row shows. Notes keep their title and Markdown body apart, but the
 * list reads like Apple Notes: a bold first line, then a plain-text preview.
 */

const SNIPPET_MAX = 160

/** One line of Markdown as plain text. Fence lines and rules become empty. */
function plain(line: string): string {
  if (/^\s*(```|~~~)/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return ''
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links, including note links
    .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)+/, '') // block markers
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!~<>&])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Title: the note's title, or its first line of text when it has none.
 * Snippet: the rest of the text on one line. Both are empty for an empty note.
 */
export function rowText(note: { title: string; body: string }): { title: string; snippet: string } {
  const lines = note.body.split('\n').map(plain).filter(Boolean)
  const title = note.title.trim()
  const rest = title ? lines : lines.slice(1)
  return { title: title || lines[0] || '', snippet: rest.join(' ').slice(0, SNIPPET_MAX) }
}
