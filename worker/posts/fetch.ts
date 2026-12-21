/**
 * The only code that talks to a platform. Every request is validated by
 * `parsePostUrl` (SSRF guard), redirects are followed by hand so each hop is
 * re-validated, the body is read as a capped stream, and one deadline covers
 * the whole call: headers, redirects and body.
 */
import { parsePostUrl, type Platform } from './url'

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>

/** Link-preview crawler UA: Instagram, Threads and TikTok serve OG tags to it (checked live; Facebook still serves a login wall). */
export const CRAWLER_UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'
export const MAX_REDIRECTS = 4
export const MAX_HTML_BYTES = 512 * 1024
export const MAX_JSON_BYTES = 64 * 1024

/** One timer for everything a fetchPostMeta call does. Racing it also covers a fetch that ignores its AbortSignal. */
export class Deadline {
  readonly signal: AbortSignal
  private readonly controller = new AbortController()
  private readonly timer: ReturnType<typeof setTimeout>
  private readonly expired: Promise<never>

  constructor(ms: number) {
    this.signal = this.controller.signal
    let expire!: (e: Error) => void
    this.expired = new Promise<never>((_, reject) => (expire = reject))
    this.timer = setTimeout(() => {
      this.controller.abort()
      expire(new Error('timeout'))
    }, ms)
    this.expired.catch(() => {}) // only run() observes it
  }

  run<T>(p: Promise<T>): Promise<T> {
    return Promise.race([p, this.expired])
  }

  stop() {
    clearTimeout(this.timer)
  }
}

export interface Got {
  /** The validated URL the body came from, after redirects. */
  url: URL
  platform: Exclude<Platform, 'other'>
  text: string
}

const abandon = (res: Response) => void res.body?.cancel().catch(() => {})

/**
 * Reads at most `maxBytes` and drops the rest. Oversized pages are truncated,
 * not rejected: live Instagram and Threads pages are 0.9-1.3 MB but their OG
 * tags sit in the first 15 KB. (It does not stop at </head>: that string can
 * appear inside a head <script>, and the scanner already handles it.)
 */
async function readCapped(res: Response, maxBytes: number, deadline: Deadline): Promise<string> {
  if (!res.body) return (await deadline.run(res.text())).slice(0, maxBytes)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  try {
    while (bytes < maxBytes) {
      const { done, value } = await deadline.run(reader.read())
      if (done) break
      const chunk = value.length > maxBytes - bytes ? value.subarray(0, maxBytes - bytes) : value
      bytes += chunk.length
      text += decoder.decode(chunk, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    reader.cancel().catch(() => {}) // not awaited: a stalled stream must not hold the deadline open
  }
}

export async function guardedGet(
  start: URL,
  kind: 'html' | 'json',
  fetcher: Fetcher,
  deadline: Deadline,
): Promise<Got> {
  let next = start.href
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = parsePostUrl(next)
    if (!target) throw new Error('blocked url')
    const res = await deadline.run(
      fetcher(target.url.href, {
        method: 'GET',
        redirect: 'manual',
        signal: deadline.signal,
        headers: {
          'user-agent': CRAWLER_UA,
          accept: kind === 'html' ? 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' : 'application/json',
          'accept-language': 'en-US,en;q=0.9',
        },
      }),
    )
    if (res.status >= 300 && res.status < 400) {
      abandon(res)
      const location = res.headers.get('location')
      if (!location) throw new Error('redirect without location')
      next = new URL(location, target.url).href // relative Location resolves against this hop
      continue
    }
    if (!res.ok) {
      abandon(res)
      throw new Error(`status ${res.status}`)
    }
    const type = res.headers.get('content-type') ?? ''
    if (kind === 'html' && type && !/html|xml/i.test(type)) {
      abandon(res)
      return { url: target.url, platform: target.platform, text: '' }
    }
    const text = await readCapped(res, kind === 'html' ? MAX_HTML_BYTES : MAX_JSON_BYTES, deadline)
    return { url: target.url, platform: target.platform, text }
  }
  throw new Error('too many redirects')
}
