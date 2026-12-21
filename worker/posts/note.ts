/**
 * A saved post is an ordinary note: this turns post metadata into its title,
 * Markdown body and labels. Pure, so the route only does the storing.
 */
import type { Platform } from './url'

export const POSTS_LABEL = 'Posts'
const MAX_TITLE = 80

const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  threads: 'Threads',
  other: '',
}

export interface PostNoteInput {
  platform: Platform
  /** Tracking-free URL of the post. */
  canonicalUrl: string
  author: string
  caption: string
  imageUrl: string
  /** Hostname of the shared link: the last-resort title. */
  host: string
  /** Text that came with the link (iOS share sheet), used when there is no caption. */
  text?: string
}

/** Percent-encode what would end a Markdown link target early. */
const linkTarget = (url: string) => url.replace(/[()<>\s]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))

/** The exact line start the note carries, which is also what a repeat save looks for. */
export const originalPostLink = (canonicalUrl: string) => `[Original post](${linkTarget(canonicalUrl)})`

const firstLine = (s: string) => s.split('\n').find((l) => l.trim())?.trim() ?? ''

/** Cut by code point so an emoji or a Vietnamese letter is never split. */
function truncate(s: string, max: number) {
  const chars = [...s]
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : s
}

export function buildPostNote(p: PostNoteInput): { title: string; body: string; labels: string[] } {
  const caption = p.caption.trim() || p.text?.trim() || ''
  const title = truncate(firstLine(caption) || p.author || p.host, MAX_TITLE)
  const link = originalPostLink(p.canonicalUrl) + (p.author ? ` · ${p.author}` : '')
  const body = [caption, p.imageUrl ? `![](${linkTarget(p.imageUrl)})` : '', link].filter(Boolean).join('\n\n')
  return { title, body, labels: [POSTS_LABEL, PLATFORM_LABEL[p.platform]].filter(Boolean) }
}

/** The share-sheet text without the link it came with (iOS often sends "caption https://…" or just the link). */
export function textWithoutUrl(text: string | undefined, url: string): string {
  return (text ?? '').split(url).join(' ').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
}
