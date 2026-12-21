/**
 * Post metadata for a shared social link: platform, canonical URL, author,
 * caption and preview image. `fetchPostMeta` never throws. When nothing can be
 * read it returns the link with empty fields, so the caller can still save it.
 */
import { extractPost, parseOEmbed, type OEmbed } from './extract'
import { Deadline, guardedGet, type Fetcher, type Got } from './fetch'
import { scanHead, type PageHead } from './html'
import { canonicalize, detectPlatform, isWallUrl, parsePostUrl, type Platform } from './url'

export type { Platform } from './url'
export type { Fetcher } from './fetch'
export { canonicalize, detectPlatform, parsePostUrl } from './url'

export interface PostMeta {
  platform: Platform
  /** The link as shared. */
  url: string
  /** Tracking-free URL after redirects; equals `url` when the fetch failed. */
  canonicalUrl: string
  author: string
  caption: string
  imageUrl: string
}

export interface PostMetaOptions {
  /** Defaults to the global fetch. Tests and callers can inject their own. */
  fetch?: Fetcher
  /** One deadline for every hop, the body read and the oEmbed call. Default 8000. */
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 8000
const TIKTOK_OEMBED = 'https://www.tiktok.com/oembed'

export async function fetchPostMeta(url: string, opts: PostMetaOptions = {}): Promise<PostMeta> {
  const raw = String(url)
  const failed: PostMeta = { platform: detectPlatform(raw), url: raw, canonicalUrl: raw, author: '', caption: '', imageUrl: '' }
  const target = parsePostUrl(raw)
  if (!target) return failed
  const fetcher: Fetcher = opts.fetch ?? ((input, init) => fetch(input, init))
  const deadline = new Deadline(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  try {
    const page: Got | null = await guardedGet(target.url, 'html', fetcher, deadline).catch(() => null)
    // A login wall's tags describe the wall, not the post.
    const usable = page && !isWallUrl(page.url) ? page : null
    const head: PageHead | null = usable ? scanHead(usable.text) : null
    const platform = usable?.platform ?? target.platform
    const landed = usable?.url ?? target.url

    let oembed: OEmbed | null = null
    if (platform === 'tiktok') {
      const endpoint = new URL(TIKTOK_OEMBED)
      endpoint.searchParams.set('url', canonicalize(landed, 'tiktok'))
      oembed = await guardedGet(endpoint, 'json', fetcher, deadline).then((r) => parseOEmbed(r.text), () => null)
    }
    if (!head && !oembed && !usable) return failed

    const fields = extractPost(platform, landed, head, oembed)
    return { platform, url: raw, canonicalUrl: canonicalOf(head, landed, platform), ...fields }
  } catch {
    return failed
  } finally {
    deadline.stop()
  }
}

/** og:url when it is a valid post URL on an allowed host, else the URL the page was served from. */
function canonicalOf(head: PageHead | null, landed: URL, platform: Exclude<Platform, 'other'>): string {
  const og = head?.meta['og:url'] ? parsePostUrl(head.meta['og:url'].trim()) : null
  const chosen = og && og.platform === platform && !isWallUrl(og.url) ? og : { url: landed, platform }
  return canonicalize(chosen.url, platform)
}
