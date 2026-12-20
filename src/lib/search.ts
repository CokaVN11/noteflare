// One implementation for the web app, the SDK and the CLI: the code lives in packages/client.
import { foldText } from '../../packages/client/src/search.js'
export * from '../../packages/client/src/search.js'

/**
 * Where the terms occur in `text`, as [start, end) offsets into the text as written
 * (accents and case included), sorted and merged. For highlighting search matches.
 */
export function findMatches(text: string, terms: readonly string[]): [number, number][] {
  if (!terms.length || !text) return []
  // Fold one character at a time, remembering where each folded character came from.
  let foldedText = ''
  const origin: number[] = []
  let i = 0
  for (const char of text) {
    const f = foldText(char)
    for (let k = 0; k < f.length; k++) origin.push(i)
    foldedText += f
    i += char.length
  }
  origin.push(text.length)

  const found: [number, number][] = []
  for (const term of terms) {
    for (let at = foldedText.indexOf(term); at !== -1; at = foldedText.indexOf(term, at + term.length)) {
      let end = origin[at + term.length]
      // Accents typed after the last letter ("u" + combining acute) belong to the match.
      const last = origin[at + term.length - 1]
      if (end === last) end = last + 1
      while (end < text.length && foldText(text[end]) === '' && text[end].trim() !== '') end++
      found.push([origin[at], end])
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: [number, number][] = []
  for (const range of found) {
    const prev = merged[merged.length - 1]
    if (prev && range[0] <= prev[1]) prev[1] = Math.max(prev[1], range[1])
    else merged.push(range)
  }
  return merged
}
