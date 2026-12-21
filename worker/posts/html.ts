/**
 * A small, tolerant scanner for the <head> of a page: <meta> tags and <title>.
 * It is not an HTML parser. It skips comments, <script> and <style> bodies so
 * markup inside them is never mistaken for a tag, honours quoted attribute
 * values that contain ">", and stops at </head>.
 */

export interface PageHead {
  /** Lowercased `property`/`name` -> decoded `content`. The first tag for a key wins. */
  meta: Record<string, string>
  /** Decoded <title>, whitespace collapsed. */
  title: string
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»',
}

/** Decodes named, decimal and hex entities in a single pass, so "&amp;lt;" becomes "&lt;", not "<". */
export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,8}));/g, (whole, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : whole
    const cp = dec ? Number(dec) : parseInt(hex, 16)
    if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return whole
    return String.fromCodePoint(cp)
  })
}

const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

/** Reads the attributes of one tag. `body` is the text after the tag name, up to the closing ">". */
function attributes(body: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const m of body.matchAll(ATTR_RE)) {
    const key = m[1].toLowerCase()
    if (!(key in attrs)) attrs[key] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return attrs
}

/** Index of the ">" that closes a tag starting at `from`, skipping quoted values. -1 when unclosed. */
function tagEnd(html: string, from: number): number {
  let quote = ''
  let prev = '' // last non-space character outside a quoted value
  for (let i = from; i < html.length; i++) {
    const c = html[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if ((c === '"' || c === "'") && prev === '=') {
      quote = c // only a quote right after "=" opens a value
    } else if (c === '>') {
      return i
    }
    if (!quote && !/\s/.test(c)) prev = c
  }
  return -1
}

/** Case-insensitive indexOf for a plain-text needle. Not done by lowercasing the page: that can change string length, and so every index. */
function findCi(html: string, needle: string, from: number): number {
  const re = new RegExp(needle, 'gi')
  re.lastIndex = from
  return re.exec(html)?.index ?? -1
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim()

export function scanHead(html: string): PageHead {
  const meta: Record<string, string> = {}
  let title = ''
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt === -1) break
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      if (end === -1) break
      i = end + 3
      continue
    }
    const nameMatch = /^<(\/?)([A-Za-z][A-Za-z0-9]*)/.exec(html.slice(lt, lt + 24))
    if (!nameMatch) {
      i = lt + 1
      continue
    }
    const closing = nameMatch[1] === '/'
    const name = nameMatch[2].toLowerCase()
    const afterName = lt + nameMatch[0].length
    if (closing) {
      if (name === 'head') break
      i = afterName
      continue
    }
    if (name === 'script' || name === 'style') {
      const end = findCi(html, '</' + name, afterName)
      if (end === -1) break
      i = end + 2 + name.length
      continue
    }
    if (name === 'title') {
      const open = html.indexOf('>', afterName)
      if (open === -1) break
      const end = findCi(html, '</title', open)
      if (!title) title = collapse(decodeEntities(html.slice(open + 1, end === -1 ? undefined : end)))
      i = end === -1 ? html.length : end + 7
      continue
    }
    const end = tagEnd(html, afterName)
    if (end === -1) break
    if (name === 'meta') {
      const a = attributes(html.slice(afterName, end))
      const key = (a.property ?? a.name ?? a.itemprop ?? '').toLowerCase()
      if (key && a.content !== undefined && !(key in meta)) meta[key] = a.content
    }
    i = end + 1
  }
  return { meta, title }
}
