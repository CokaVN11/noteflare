/**
 * Which URLs the post-metadata fetcher may touch, and what a saved post's
 * canonical URL looks like.
 *
 * This is the SSRF boundary: the Worker only ever requests a URL that passed
 * `parsePostUrl`, and it requests `url.href` of the parsed object, so what was
 * validated is exactly what is fetched.
 */

export type Platform = 'instagram' | 'facebook' | 'tiktok' | 'threads' | 'other'

/** Domains whose subdomains are accepted too (www., m., vm., vt., l., ...). */
const MAIN_DOMAINS: Record<Exclude<Platform, 'other'>, string[]> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com'],
  tiktok: ['tiktok.com'],
  threads: ['threads.net', 'threads.com'],
}

/** Share short-domains: the exact host only. */
const SHORT_DOMAINS: Record<string, Exclude<Platform, 'other'>> = {
  'instagr.am': 'instagram',
  'fb.watch': 'facebook',
  'fb.me': 'facebook',
}

/** Platform for a hostname, or 'other' when it is not an allowed host. Dot boundaries are respected. */
export function platformForHost(host: string): Platform {
  const h = host.toLowerCase()
  const short = SHORT_DOMAINS[h]
  if (short) return short
  for (const [platform, domains] of Object.entries(MAIN_DOMAINS)) {
    if (domains.some((d) => h === d || h.endsWith('.' + d))) return platform as Platform
  }
  return 'other'
}

/**
 * The fetch-safe form of a URL: https only, an allowed platform host, no
 * userinfo, no explicit port. IP literals, localhost and every other domain
 * fail the host allowlist; a trailing-dot host ("instagram.com.") fails too.
 */
export function parsePostUrl(raw: string): { url: URL; platform: Exclude<Platform, 'other'> } | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const platform = platformForHost(url.hostname)
  return platform === 'other' ? null : { url, platform }
}

/** Platform of any URL string by hostname alone (used to label a failed fetch). Never throws. */
export function detectPlatform(raw: string): Platform {
  try {
    return platformForHost(new URL(raw).hostname)
  } catch {
    return 'other'
  }
}

/**
 * Facebook identifies some content by query parameter (watch/?v=,
 * permalink.php?story_fbid=&id=, photo.php?fbid=), so those are kept.
 * Everything else (utm_*, fbclid, igsh, mibextid, _t, hl, ...) is dropped.
 * The other platforms identify a post by path alone, so all params go.
 */
const FACEBOOK_KEEP = new Set(['v', 'story_fbid', 'id', 'fbid', 'set'])

/** Subdomains that serve the same content as www. */
const WWW_ALIASES = new Set(['m', 'mobile', 'touch', 'mbasic', 'web'])

const WALL_PATHS = /^\/(?:login|checkpoint|accounts\/login|accounts\/emailsignup|privacy\/consent)(?:[/.]|$)/i

/** True for the login / consent walls platforms redirect crawlers to. Their OG tags describe the wall, not the post. */
export function isWallUrl(url: URL): boolean {
  return WALL_PATHS.test(url.pathname)
}

/** A stable, tracking-free URL for a saved post, so the same post saved twice dedupes. */
export function canonicalize(url: URL, platform: Exclude<Platform, 'other'>): string {
  const u = new URL(url.href)
  u.hash = ''
  const base = MAIN_DOMAINS[platform].find((d) => u.hostname === d || u.hostname.endsWith('.' + d))
  if (base) {
    const prefix = u.hostname === base ? [] : u.hostname.slice(0, -(base.length + 1)).split('.')
    // apex and m./web./... -> www.; vm./vt./l. and other subdomains stay as they are.
    if (prefix.length === 0 || (prefix.length === 1 && WWW_ALIASES.has(prefix[0]))) u.hostname = 'www.' + base
  }
  const kept = new URLSearchParams()
  if (platform === 'facebook') {
    for (const [k, v] of u.searchParams) if (FACEBOOK_KEEP.has(k)) kept.append(k, v)
  }
  u.search = kept.toString()
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '') || '/'
  return u.href
}
