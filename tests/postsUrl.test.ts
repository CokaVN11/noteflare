import { describe, expect, it } from 'vitest'
import { canonicalize, detectPlatform, parsePostUrl } from '../worker/posts/url'

const ok = (u: string) => parsePostUrl(u)?.platform ?? null

describe('post URL allowlist (SSRF guard)', () => {
  it('accepts the four platforms and their share short-domains over https', () => {
    expect(ok('https://www.instagram.com/p/abc/')).toBe('instagram')
    expect(ok('https://instagram.com/reel/abc/')).toBe('instagram')
    expect(ok('https://instagr.am/p/abc')).toBe('instagram')
    expect(ok('https://www.facebook.com/reel/1')).toBe('facebook')
    expect(ok('https://m.facebook.com/story.php?story_fbid=1&id=2')).toBe('facebook')
    expect(ok('https://fb.watch/abc/')).toBe('facebook')
    expect(ok('https://fb.me/abc')).toBe('facebook')
    expect(ok('https://www.tiktok.com/@u/video/1')).toBe('tiktok')
    expect(ok('https://vm.tiktok.com/ZM123/')).toBe('tiktok')
    expect(ok('https://vt.tiktok.com/ZS123/')).toBe('tiktok')
    expect(ok('https://www.threads.net/@u/post/abc')).toBe('threads')
    expect(ok('https://threads.com/@u/post/abc')).toBe('threads')
    expect(ok('https://WWW.Instagram.COM/p/abc')).toBe('instagram')
    expect(ok('https://www.instagram.com:443/p/abc')).toBe('instagram') // 443 is the default port
  })

  it.each([
    ['plain http', 'http://www.instagram.com/p/abc'],
    ['userinfo', 'https://user:pw@www.instagram.com/p/abc'],
    ['username only', 'https://www.instagram.com@evil.example/p/abc'],
    ['non-443 port', 'https://www.instagram.com:8443/p/abc'],
    ['IPv4 literal', 'https://127.0.0.1/p/abc'],
    ['metadata IP', 'https://169.254.169.254/latest/meta-data'],
    ['IPv6 literal', 'https://[::1]/'],
    ['integer IPv4', 'https://2130706433/'],
    ['localhost', 'https://localhost/'],
    ['a localhost subdomain', 'https://instagram.com.localhost/'],
    ['other domain', 'https://example.com/p/abc'],
    ['suffix without a dot boundary', 'https://evilinstagram.com/p/abc'],
    ['platform name as a subdomain of another domain', 'https://instagram.com.evil.example/p/abc'],
    ['hyphen lookalike', 'https://evil-instagram.com/'],
    ['trailing-dot host', 'https://www.instagram.com./p/abc'],
    ['short-domain subdomain', 'https://evil.fb.me/'],
    ['non-http scheme', 'javascript:alert(1)'],
    ['ftp', 'ftp://www.instagram.com/p/abc'],
    ['garbage', 'not a url'],
    ['empty', ''],
  ])('rejects %s', (_label, url) => {
    expect(parsePostUrl(url)).toBeNull()
  })

  it('detects the platform from the host alone, for labelling a link that will not be fetched', () => {
    expect(detectPlatform('http://www.instagram.com/p/abc')).toBe('instagram')
    expect(detectPlatform('https://example.com/')).toBe('other')
    expect(detectPlatform('nope')).toBe('other')
  })
})

describe('canonicalize', () => {
  const canon = (u: string) => {
    const p = parsePostUrl(u)!
    return canonicalize(p.url, p.platform)
  }

  it('drops every query param and the fragment for platforms that identify a post by path', () => {
    expect(canon('https://www.instagram.com/p/abc/?igsh=x&utm_source=ig_web_copy_link&img_index=2#c')).toBe('https://www.instagram.com/p/abc')
    expect(canon('https://www.tiktok.com/@u/video/1?_t=8x&_r=1&is_from_webapp=1&sender_device=pc&lang=en')).toBe('https://www.tiktok.com/@u/video/1')
    expect(canon('https://www.threads.net/@u/post/abc?xmt=AQ&slof=1&hl=en')).toBe('https://www.threads.net/@u/post/abc')
  })

  it('keeps the Facebook params that are the content id, and drops the tracking', () => {
    expect(canon('https://www.facebook.com/watch/?v=123&mibextid=abc&fbclid=zzz')).toBe('https://www.facebook.com/watch?v=123')
    expect(canon('https://www.facebook.com/permalink.php?story_fbid=11&id=22&utm_medium=x&ref=share')).toBe(
      'https://www.facebook.com/permalink.php?story_fbid=11&id=22',
    )
    expect(canon('https://www.facebook.com/photo.php?fbid=33&set=a.44&__tn__=x')).toBe('https://www.facebook.com/photo.php?fbid=33&set=a.44')
  })

  it('folds apex and mobile hosts into www and trims the trailing slash, so one post dedupes', () => {
    expect(canon('https://instagram.com/p/abc/')).toBe('https://www.instagram.com/p/abc')
    expect(canon('https://m.facebook.com/reel/1/')).toBe('https://www.facebook.com/reel/1')
    expect(canon('https://tiktok.com/@u/video/1')).toBe('https://www.tiktok.com/@u/video/1')
  })

  it('leaves short-link hosts alone', () => {
    expect(canon('https://vm.tiktok.com/ZM123/?_t=1')).toBe('https://vm.tiktok.com/ZM123')
    expect(canon('https://fb.me/abc?x=1')).toBe('https://fb.me/abc')
  })
})
