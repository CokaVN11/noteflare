/**
 * Turns scanned page tags (and TikTok oEmbed JSON) into author / caption /
 * image. Pure functions; the patterns come from what each platform's
 * logged-out page actually serves to a link-preview crawler.
 *
 * Author format: "Display Name (@handle)" when both are known, else whichever
 * one is, with a leading "@" for a bare handle.
 */
import type { PageHead } from './html'
import type { Platform } from './url'

export interface PostFields {
  author: string
  caption: string
  imageUrl: string
}

/** The usable part of TikTok's public oEmbed response. */
export interface OEmbed {
  title: string
  authorName: string
  authorHandle: string
  thumbnailUrl: string
}

const MAX_AUTHOR = 200
const MAX_CAPTION = 2000
const MAX_URL = 2048

const clamp = (s: string, max: number) => (s.length > max ? [...s.slice(0, max)].join('') : s)

/** Tidy platform text without flattening a caption's line breaks. */
function clean(s: string | undefined): string {
  return (s ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Whole-string matches for text that describes the platform or its login wall,
 * not the post. Anchored at both ends: a caption that merely starts with
 * "Sign up for ..." or "Login streak" is a real caption.
 */
const GENERIC = [
  /^(?:facebook|instagram|tiktok|threads)$/i,
  /^log ?in(?: or sign ?up)?(?: to view)?\.?$/i,
  /^log (?:into|in to) (?:facebook|instagram|threads)\.?$/i,
  /^(?:facebook|instagram)\s*[–—-]\s*log ?in(?: or sign ?up)?$/i,
  /^log ?in\s*[•·|-]\s*(?:facebook|instagram|threads)$/i,
  /^watch the full video now!?$/i, // TikTok's share-card title for every video, whatever its real caption
  /^visit tiktok to discover videos!?$/i, // TikTok's title, and the next line its description, for a video that was removed
  /^watch, follow, and discover more trending content\.?$/i,
]
const isGeneric = (s: string) => GENERIC.some((re) => re.test(s))

/** The platform's own logo, which a page without a post (a removed TikTok video) offers as its preview image. */
const PLACEHOLDER_IMAGE = /\/tiktok-logo\//i
const isPlaceholderImage = (url: URL) => PLACEHOLDER_IMAGE.test(url.pathname)

/** First non-empty, non-generic value. */
function pick(...values: (string | undefined)[]): string {
  for (const v of values) {
    const c = clean(v)
    if (c && !isGeneric(c)) return c
  }
  return ''
}

function formatAuthor(name: string, handle: string): string {
  const n = clean(name)
  if (n && handle) return `${n} (@${handle})`
  return n || (handle ? `@${handle}` : '')
}

/** "Mark Zuckerberg (@zuck) • Threads, ..." -> name + handle. */
function nameHandle(title: string): { name: string; handle: string } | null {
  const m = /^(.*?)\s*\(@([\w.]+)\)/.exec(title)
  return m ? { name: clean(m[1]), handle: m[2] } : null
}

/** The account in the URL path, where the platform puts it. */
function handleFromPath(platform: Platform, url: URL): string {
  if (platform === 'instagram') return /^\/([\w.]+)\/(?:p|reel|reels|tv)\//i.exec(url.pathname)?.[1] ?? ''
  if (platform === 'tiktok' || platform === 'threads') return /^\/@([\w.]+)/.exec(url.pathname)?.[1] ?? ''
  return ''
}

function imageFrom(head: PageHead | null, base: URL): string {
  const m = head?.meta ?? {}
  for (const raw of [m['og:image'], m['og:image:secure_url'], m['twitter:image'], m['twitter:image:src']]) {
    if (!raw) continue
    try {
      const u = new URL(raw.trim(), base)
      if (u.protocol === 'https:' && !isPlaceholderImage(u)) return u.href
    } catch {
      // try the next candidate
    }
  }
  return ''
}

const QUOTED = String.raw`["“]([\s\S]*)["”]\.?$`

/** og:description / description, "3,689 likes, 72 comments - handle on June 16, 2015: "caption"." */
const IG_DESC = new RegExp(String.raw`(?:^|\s-\s)([\w.]+)\s+on\s+[^:"“”]+:\s*` + QUOTED)
/** og:title, `Name on Instagram: "caption"`. */
const IG_TITLE = new RegExp(String.raw`^(.*?)\s+on Instagram:\s*` + QUOTED)
/** og:title, `Caption TikTok · Display Name`. */
const TT_TITLE = /^([\s\S]*?)\s*TikTok\s*[·|]\s*(.+)$/
/** og:description, `TikTok video from Name (@handle): "caption"`. */
const TT_DESC = new RegExp(String.raw`TikTok video from\s+(.*?)\s*\(@([\w.]+)\):\s*` + QUOTED)

function instagram(head: PageHead, url: URL): Omit<PostFields, 'imageUrl'> {
  const m = head.meta
  const desc = pick(m['og:description'], m.description, m['twitter:description'])
  const title = pick(m['og:title'], m['twitter:title'], head.title)
  const d = IG_DESC.exec(desc)
  const t = IG_TITLE.exec(title)
  const nh = nameHandle(pick(m['twitter:title'], m['og:title']))
  return {
    author: formatAuthor(t?.[1] || nh?.name || '', d?.[1] ?? nh?.handle ?? handleFromPath('instagram', url)),
    caption: clean(d?.[2] ?? t?.[2]),
  }
}

function tiktok(head: PageHead | null, url: URL, oe: OEmbed | null): Omit<PostFields, 'imageUrl'> {
  const m = head?.meta ?? {}
  const title = pick(m['og:title'], m['twitter:title'], head?.title)
  const d = TT_DESC.exec(pick(m['og:description'], m.description))
  const t = TT_TITLE.exec(title)
  const profile = /^(.+?) on TikTok$/.exec(title)
  return {
    author: formatAuthor(
      oe?.authorName || d?.[1] || t?.[2] || profile?.[1] || '',
      oe?.authorHandle || d?.[2] || handleFromPath('tiktok', url),
    ),
    caption: clean(oe?.title || d?.[3] || t?.[1]),
  }
}

function threads(head: PageHead, url: URL): Omit<PostFields, 'imageUrl'> {
  const m = head.meta
  const title = pick(m['og:title'], m['twitter:title'], head.title)
  const nh = nameHandle(title)
  const named = /^(.+?) on Threads$/.exec(title)
  // A profile's description is its bio and follower counts, not a post.
  const isPost = /^\/@[^/]+\/post\//.test(url.pathname)
  return {
    author: formatAuthor(nh?.name || named?.[1] || '', nh?.handle ?? handleFromPath('threads', url)),
    caption: isPost ? pick(m['og:description'], m['twitter:description'], m.description) : '',
  }
}

function facebook(head: PageHead): Omit<PostFields, 'imageUrl'> {
  const m = head.meta
  const title = pick(m['og:title'], m['twitter:title'], head.title).replace(/\s*[|–—-]\s*Facebook$/i, '')
  const desc = pick(m['og:description'], m['twitter:description'], m.description)
  return { author: title === desc ? '' : title, caption: desc }
}

/**
 * Author, caption and image for a post. `head` is null when the page could
 * not be fetched (TikTok can still answer from oEmbed alone).
 */
export function extractPost(platform: Platform, url: URL, head: PageHead | null, oe: OEmbed | null = null): PostFields {
  let fields: Omit<PostFields, 'imageUrl'> = { author: '', caption: '' }
  if (platform === 'tiktok') fields = tiktok(head, url, oe)
  else if (head && platform === 'instagram') fields = instagram(head, url)
  else if (head && platform === 'threads') fields = threads(head, url)
  else if (head && platform === 'facebook') fields = facebook(head)
  return {
    author: clamp(fields.author, MAX_AUTHOR),
    caption: clamp(isGeneric(fields.caption) ? '' : fields.caption, MAX_CAPTION),
    imageUrl: clamp(oeImage(oe) || imageFrom(head, url), MAX_URL),
  }
}

function oeImage(oe: OEmbed | null): string {
  try {
    const u = oe?.thumbnailUrl ? new URL(oe.thumbnailUrl) : null
    return u?.protocol === 'https:' && !isPlaceholderImage(u) ? u.href : ''
  } catch {
    return ''
  }
}

/** TikTok oEmbed JSON. Null unless it carries a title or an author: the live endpoint sometimes returns only the embed iframe. */
export function parseOEmbed(text: string): OEmbed | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const str = (k: string) => {
    const v = (data as Record<string, unknown>)[k]
    return typeof v === 'string' ? v : ''
  }
  const oe = {
    title: clean(str('title')),
    authorName: clean(str('author_name')),
    authorHandle: /^@?([\w.]+)$/.exec(str('author_unique_id'))?.[1] ?? '',
    thumbnailUrl: str('thumbnail_url'),
  }
  return oe.title || oe.authorName ? oe : null
}
