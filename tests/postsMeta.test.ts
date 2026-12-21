import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { fetchPostMeta, type Fetcher } from '../worker/posts'

const fixture = (name: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'posts', `${name}.html`), 'utf8')

const html = (body: string, status = 200) => () =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
const json = (body: unknown) => () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const redirect = (to: string, status = 302) => () => new Response(null, { status, headers: { location: to } })

type Route = () => Response | Promise<Response>

/** A fetch stub that records every request and answers from a table. Unknown URLs are 404. */
function stub(routes: Record<string, Route>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch: Fetcher = async (url, init) => {
    calls.push({ url, init })
    return routes[url]?.() ?? new Response('not found', { status: 404 })
  }
  return { fetch, calls, urls: () => calls.map((c) => c.url) }
}

const failedFor = (url: string, platform: string) => ({ platform, url, canonicalUrl: url, author: '', caption: '', imageUrl: '' })

const OEMBED = 'https://www.tiktok.com/oembed?url='
const TIKTOK = 'https://www.tiktok.com/@pat.example/video/7000000000000000001'

describe('fetchPostMeta per platform (fixtures mirror live markup, text is synthetic)', () => {
  it('Instagram: author and caption from the description pattern, image and canonical decoded', async () => {
    const input = 'https://www.instagram.com/p/Abc123xyz/?igsh=MXx&utm_source=ig_web_copy_link'
    const s = stub({ 'https://www.instagram.com/p/Abc123xyz/?igsh=MXx&utm_source=ig_web_copy_link': html(fixture('instagram-reel')) })
    const meta = await fetchPostMeta(input, { fetch: s.fetch })
    expect(meta).toEqual({
      platform: 'instagram',
      url: input,
      canonicalUrl: 'https://www.instagram.com/jane_example/reel/Abc123xyz',
      author: 'Jane Example (@jane_example)',
      caption: "Sleepy cat & the 'big' nap.\n\nDay 2: still asleep",
      // The CDN URL is signed: an undecoded &amp; would break it.
      imageUrl: 'https://scontent.cdninstagram.com/v/t51.71878-15/111_n.jpg?stp=cmp1_dst-jpg_e35_s640x640_tt6&_nc_cat=108&ccb=7-5&oh=00_AB&oe=65A1B2C3',
    })
    expect(s.calls).toHaveLength(1)
  })

  it('Instagram: falls back to the og:title quote, then to twitter:image, then to the URL for the handle', async () => {
    const page = fixture('instagram-reel')
      .replace(/<meta name="description"[^>]*>\s*/s, '')
      .replace(/<meta property="og:description"[^>]*>\s*/s, '')
      .replace('<meta name="twitter:title"', '<meta name="x-removed"')
      .replace(/<meta property="og:image"[^>]*>\s*/, '')
    const s = stub({ 'https://www.instagram.com/jane_example/reel/Abc123xyz': html(page) })
    const meta = await fetchPostMeta('https://www.instagram.com/jane_example/reel/Abc123xyz', { fetch: s.fetch })
    expect(meta.author).toBe('Jane Example (@jane_example)')
    expect(meta.caption).toBe("Sleepy cat & the 'big' nap.\n\nDay 2: still asleep")
    expect(meta.imageUrl).toContain('/111_n.jpg?stp=')
  })

  it('Threads: caption is the full og:description (not the truncated twitter one), canonical follows the .net -> .com redirect', async () => {
    const s = stub({
      'https://www.threads.net/@sam.sample/post/Zz9Yy8Xx7?xmt=AQ&slof=1': redirect('https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7?xmt=AQ&slof=1', 301),
      'https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7?xmt=AQ&slof=1': html(fixture('threads-post')),
    })
    const meta = await fetchPostMeta('https://www.threads.net/@sam.sample/post/Zz9Yy8Xx7?xmt=AQ&slof=1', { fetch: s.fetch })
    expect(meta).toMatchObject({
      platform: 'threads',
      canonicalUrl: 'https://www.threads.com/@sam.sample/post/Zz9Yy8Xx7',
      author: 'Sam Sample (@sam.sample)',
      caption: "Shipping a notes app today. It's small, it's fast, and it keeps your data yours.",
      imageUrl: 'https://scontent.xx.fbcdn.net/v/t39.92108-6/555_n.jpg?_nc_cat=104&ccb=1-7&_nc_sid=554f3c',
    })
    expect(s.calls).toHaveLength(2)
  })

  it('Threads: a profile link gets the author but no caption (its description is a bio and follower counts)', async () => {
    const s = stub({ 'https://www.threads.com/@sam.sample': html(fixture('threads-profile')) })
    const meta = await fetchPostMeta('https://www.threads.com/@sam.sample', { fetch: s.fetch })
    expect(meta).toMatchObject({ author: 'Sam Sample (@sam.sample)', caption: '', canonicalUrl: 'https://www.threads.com/@sam.sample' })
  })

  it('TikTok without a usable oEmbed: author from the OG title and the URL, boilerplate caption dropped', async () => {
    const s = stub({
      [`${TIKTOK}?_t=8x&_r=1`]: html(fixture('tiktok-video')),
      // What the live endpoint returned: the embed iframe and nothing else.
      [OEMBED + encodeURIComponent(TIKTOK)]: json({ version: '1.0', type: 'video', html: '<iframe></iframe>', provider_name: 'TikTok' }),
    })
    const meta = await fetchPostMeta(`${TIKTOK}?_t=8x&_r=1`, { fetch: s.fetch })
    expect(s.urls()).toEqual([`${TIKTOK}?_t=8x&_r=1`, OEMBED + encodeURIComponent(TIKTOK)])
    expect(meta).toEqual({
      platform: 'tiktok',
      url: `${TIKTOK}?_t=8x&_r=1`,
      canonicalUrl: TIKTOK,
      author: 'Pat, Pip & Pop (@pat.example)',
      caption: '',
      imageUrl:
        'https://p16-common-sign.tiktokcdn.com/tos-maliva-p-0068/abc~tplv-photomode-video-share-card:1200:630:20.jpeg?dr=14555&x-expires=1829311200&x-signature=x%2BPGX761tx%3D&t=4d5b0474',
    })
  })

  it('TikTok: the OG title carries the caption when the creator wrote one', async () => {
    const page = fixture('tiktok-video').replaceAll('Watch the full video now! TikTok', 'Best beach day ever #fyp TikTok')
    const s = stub({ [TIKTOK]: html(page) })
    const meta = await fetchPostMeta(TIKTOK, { fetch: s.fetch })
    expect(meta.caption).toBe('Best beach day ever #fyp')
    expect(meta.author).toBe('Pat, Pip & Pop (@pat.example)')
  })

  it('TikTok: prefers oEmbed author, caption and thumbnail when it answers with them', async () => {
    const s = stub({
      [TIKTOK]: html(fixture('tiktok-video')),
      [OEMBED + encodeURIComponent(TIKTOK)]: json({
        title: 'Best beach day ever #fyp',
        author_name: 'Pat Example',
        author_unique_id: 'pat.example',
        thumbnail_url: 'https://p16.tiktokcdn.com/thumb.jpeg?x=1&y=2',
      }),
    })
    const meta = await fetchPostMeta(TIKTOK, { fetch: s.fetch })
    expect(meta).toMatchObject({
      author: 'Pat Example (@pat.example)',
      caption: 'Best beach day ever #fyp',
      imageUrl: 'https://p16.tiktokcdn.com/thumb.jpeg?x=1&y=2',
    })
  })

  it('TikTok: a vm. short link is followed, and oEmbed is asked about the resolved, cleaned URL', async () => {
    const s = stub({
      'https://vm.tiktok.com/ZM123/': redirect(`${TIKTOK}?_t=8x&share_app_id=1`),
      [`${TIKTOK}?_t=8x&share_app_id=1`]: html(fixture('tiktok-video')),
      [OEMBED + encodeURIComponent(TIKTOK)]: json({ title: 'Hi', author_name: 'Pat Example', author_unique_id: 'pat.example' }),
    })
    const meta = await fetchPostMeta('https://vm.tiktok.com/ZM123/', { fetch: s.fetch })
    expect(meta.canonicalUrl).toBe(TIKTOK)
    expect(meta.caption).toBe('Hi')
    expect(s.urls()).toHaveLength(3)
  })

  it('TikTok: oEmbed alone is enough when the page is blocked', async () => {
    const s = stub({
      [TIKTOK]: html('blocked', 403),
      [OEMBED + encodeURIComponent(TIKTOK)]: json({ title: 'Hi', author_name: 'Pat Example', author_unique_id: '@pat.example' }),
    })
    const meta = await fetchPostMeta(`${TIKTOK}?_t=1`, { fetch: s.fetch })
    expect(meta).toMatchObject({ platform: 'tiktok', canonicalUrl: TIKTOK, author: 'Pat Example (@pat.example)', caption: 'Hi' })
  })

  it('Facebook: a login wall yields the link with empty fields and a tracking-free canonical URL', async () => {
    const url = 'https://www.facebook.com/watch/?v=123&mibextid=abc'
    const s = stub({ [url]: html(fixture('facebook-wall')) })
    const meta = await fetchPostMeta(url, { fetch: s.fetch })
    expect(meta).toEqual({ platform: 'facebook', url, canonicalUrl: 'https://www.facebook.com/watch?v=123', author: '', caption: '', imageUrl: '' })
  })

  it('Facebook: a redirect to /login is treated as a wall, so the result is the plain failure', async () => {
    const url = 'https://www.facebook.com/reel/1462737531346417/'
    const login = 'https://www.facebook.com/login/?next=%2Freel%2F1462737531346417%2F'
    const wall = '<head><meta property="og:title" content="Log into Facebook"><meta property="og:description" content="Log into Facebook to start sharing."></head>'
    const s = stub({ [url]: redirect(login), [login]: html(wall) })
    // The login page is on an allowed host, so it is fetched, then recognised and discarded.
    expect(await fetchPostMeta(url, { fetch: s.fetch })).toEqual(failedFor(url, 'facebook'))
    expect(s.urls()).toEqual([url, login])
  })

  it('Facebook: a "Log in to Facebook" title is a wall like "Log into Facebook", not an author', async () => {
    const url = 'https://www.facebook.com/watch/?v=9'
    for (const title of ['Log in to Facebook', 'Log into Facebook', 'log in to facebook.']) {
      const page = `<head><meta property="og:title" content="${title}"></head>`
      const s = stub({ [url]: html(page) })
      expect(await fetchPostMeta(url, { fetch: s.fetch })).toMatchObject({ platform: 'facebook', author: '', caption: '' })
    }
  })

  it('TikTok: a removed video offers the TikTok logo as its image, which is dropped', async () => {
    // The live page of a video that no longer exists (checked live): TikTok's own title, description and logo.
    const removed =
      '<head><title>Visit TikTok to discover videos!</title>' +
      '<meta property="og:image" content="https://lf16-tiktok-common.ibytedtos.com/obj/tiktok-web-common-sg/mtact/static/images/tiktok-logo/poster-square.png"/>' +
      '<meta property="twitter:image" content="https://lf16-tiktok-common.ibytedtos.com/obj/tiktok-web-common-sg/mtact/static/images/tiktok-logo/poster-square.png"/>' +
      '<meta property="og:title" content="Visit TikTok to discover videos!"/>' +
      '<meta property="og:description" content="Watch, follow, and discover more trending content."/></head>'
    const s = stub({ [TIKTOK]: html(removed) })
    expect(await fetchPostMeta(TIKTOK, { fetch: s.fetch })).toEqual({
      platform: 'tiktok',
      url: TIKTOK,
      canonicalUrl: TIKTOK,
      author: '@pat.example',
      caption: '',
      imageUrl: '',
    })
  })

  it('TikTok: the logo is skipped, not the whole image, when a real thumbnail is on offer', async () => {
    const logo = 'https://lf16-tiktok-common.ibytedtos.com/obj/tiktok-web-common-sg/mtact/static/images/tiktok-logo/poster-square.png'
    const page = `<head><meta property="og:image" content="${logo}"/><meta name="twitter:image" content="https://p16.tiktokcdn.com/real.jpeg?x=1"/></head>`
    const s = stub({ [TIKTOK]: html(page), [OEMBED + encodeURIComponent(TIKTOK)]: json({ title: 'Hi', author_name: 'Pat', thumbnail_url: logo }) })
    expect(await fetchPostMeta(TIKTOK, { fetch: s.fetch })).toMatchObject({ caption: 'Hi', imageUrl: 'https://p16.tiktokcdn.com/real.jpeg?x=1' })
  })

  it('Facebook: OG title and description map to author and caption (synthetic markup, not seen live)', async () => {
    const page = `<head><meta property="og:title" content="Example Bakery | Facebook"><meta property="og:description" content="Fresh bread &amp; rolls at 7am."><meta property="og:image" content="https://scontent.xx.fbcdn.net/v/a.jpg?a=1&amp;b=2"></head>`
    const s = stub({ 'https://fb.watch/abc/': redirect('https://www.facebook.com/watch/?v=9&utm_source=x'), 'https://www.facebook.com/watch/?v=9&utm_source=x': html(page) })
    const meta = await fetchPostMeta('https://fb.watch/abc/', { fetch: s.fetch })
    expect(meta).toMatchObject({
      platform: 'facebook',
      canonicalUrl: 'https://www.facebook.com/watch?v=9',
      author: 'Example Bakery',
      caption: 'Fresh bread & rolls at 7am.',
      imageUrl: 'https://scontent.xx.fbcdn.net/v/a.jpg?a=1&b=2',
    })
  })

  it('sends a crawler UA, no cookies, and asks not to follow redirects itself', async () => {
    const s = stub({ 'https://www.instagram.com/p/a': html('<head></head>') })
    await fetchPostMeta('https://www.instagram.com/p/a', { fetch: s.fetch })
    const init = s.calls[0].init
    expect(init.redirect).toBe('manual')
    expect(init.method).toBe('GET')
    const headers = new Headers(init.headers)
    expect(headers.get('user-agent')).toMatch(/facebookexternalhit/)
    expect(headers.get('cookie')).toBeNull()
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('fetchPostMeta SSRF guard', () => {
  it.each([
    ['https://example.com/post', 'other'],
    ['https://evilinstagram.com/p/a', 'other'],
    ['https://instagram.com.evil.example/p/a', 'other'],
    ['https://127.0.0.1/', 'other'],
    ['https://[::1]/', 'other'],
    ['https://localhost/', 'other'],
    ['https://169.254.169.254/latest/meta-data', 'other'],
    ['http://www.instagram.com/p/a', 'instagram'],
    ['https://user:pw@www.instagram.com/p/a', 'instagram'],
    ['https://www.instagram.com:8443/p/a', 'instagram'],
    ['not a url', 'other'],
    ['', 'other'],
  ])('never requests %s', async (url, platform) => {
    const s = stub({})
    expect(await fetchPostMeta(url, { fetch: s.fetch })).toEqual(failedFor(url, platform))
    expect(s.calls).toHaveLength(0)
  })

  it('does not throw on a non-string input', async () => {
    const s = stub({})
    await expect(fetchPostMeta(undefined as unknown as string, { fetch: s.fetch })).resolves.toMatchObject({ platform: 'other', caption: '' })
    expect(s.calls).toHaveLength(0)
  })

  it.each([
    ['another domain', 'https://evil.example/steal'],
    ['plain http', 'http://www.instagram.com/p/b'],
    ['an IP literal', 'https://127.0.0.1/admin'],
    ['the cloud metadata IP', 'https://169.254.169.254/latest/meta-data'],
    ['localhost', 'https://localhost:8787/'],
    ['a lookalike host', 'https://www.instagram.com.evil.example/p/b'],
    ['a URL with userinfo', 'https://user@www.instagram.com/p/b'],
    ['a non-443 port', 'https://www.instagram.com:444/p/b'],
    ['a scheme-relative URL to another host', '//evil.example/x'],
  ])('refuses a redirect to %s and never makes the second request', async (_label, to) => {
    const url = 'https://www.instagram.com/p/a'
    const s = stub({ [url]: redirect(to), [to]: html(fixture('instagram-reel')) })
    const meta = await fetchPostMeta(url, { fetch: s.fetch })
    expect(meta).toEqual(failedFor(url, 'instagram'))
    expect(s.urls()).toEqual([url])
  })

  it('re-validates later hops too: an allowed host that redirects through a shim to a stranger', async () => {
    const url = 'https://fb.me/abc'
    const s = stub({
      [url]: redirect('https://l.facebook.com/l.php?u=https%3A%2F%2Fevil.example'),
      'https://l.facebook.com/l.php?u=https%3A%2F%2Fevil.example': redirect('https://evil.example/'),
    })
    expect(await fetchPostMeta(url, { fetch: s.fetch })).toEqual(failedFor(url, 'facebook'))
    expect(s.calls).toHaveLength(2)
  })

  it('resolves a relative Location against the current hop', async () => {
    const s = stub({
      'https://www.instagram.com/p/a': redirect('/jane_example/p/a/'),
      'https://www.instagram.com/jane_example/p/a/': html(fixture('instagram-reel')),
    })
    const meta = await fetchPostMeta('https://www.instagram.com/p/a', { fetch: s.fetch })
    expect(meta.author).toBe('Jane Example (@jane_example)')
  })

  it('follows up to 4 redirects and gives up on the 5th', async () => {
    const hop = (n: number) => `https://www.instagram.com/hop${n}`
    const chain = (length: number) => {
      const routes: Record<string, Route> = {}
      for (let i = 0; i < length; i++) routes[hop(i)] = redirect(hop(i + 1))
      routes[hop(length)] = html(fixture('instagram-reel'))
      return stub(routes)
    }
    const four = chain(4)
    expect((await fetchPostMeta(hop(0), { fetch: four.fetch })).author).toBe('Jane Example (@jane_example)')
    const five = chain(5)
    expect(await fetchPostMeta(hop(0), { fetch: five.fetch })).toEqual(failedFor(hop(0), 'instagram'))
    expect(five.calls).toHaveLength(5)
  })

  it('stops a redirect loop', async () => {
    const a = 'https://www.instagram.com/a'
    const s = stub({ [a]: redirect(a) })
    expect(await fetchPostMeta(a, { fetch: s.fetch })).toEqual(failedFor(a, 'instagram'))
    expect(s.calls).toHaveLength(5)
  })

  it('treats a redirect with no Location as a failure', async () => {
    const url = 'https://www.instagram.com/p/a'
    const s = stub({ [url]: () => new Response(null, { status: 302 }) })
    expect(await fetchPostMeta(url, { fetch: s.fetch })).toEqual(failedFor(url, 'instagram'))
  })
})

describe('fetchPostMeta failures', () => {
  const url = 'https://www.instagram.com/p/a'

  it.each([404, 429, 500])('returns the link with empty fields on HTTP %i', async (status) => {
    const s = stub({ [url]: html('nope', status) })
    expect(await fetchPostMeta(url, { fetch: s.fetch })).toEqual(failedFor(url, 'instagram'))
  })

  it('returns the link with empty fields when fetch itself rejects, however that happens', async () => {
    const reject: Fetcher = async () => {
      throw new TypeError('network down')
    }
    expect(await fetchPostMeta(url, { fetch: reject })).toEqual(failedFor(url, 'instagram'))
    const throwSync: Fetcher = () => {
      throw new Error('sync')
    }
    expect(await fetchPostMeta(url, { fetch: throwSync })).toEqual(failedFor(url, 'instagram'))
  })

  it('does not parse a non-HTML response', async () => {
    const s = stub({ [url]: () => new Response('<meta property="og:title" content="x">', { headers: { 'content-type': 'image/png' } }) })
    expect(await fetchPostMeta(url, { fetch: s.fetch })).toMatchObject({ author: '', caption: '', imageUrl: '' })
  })

  it('does not return an image URL that is not https', async () => {
    const s = stub({ [url]: html('<head><meta property="og:image" content="http://cdn.example/a.jpg"><meta name="twitter:image" content="javascript:alert(1)"></head>') })
    expect((await fetchPostMeta(url, { fetch: s.fetch })).imageUrl).toBe('')
  })

  it.each([
    ['threads', 'https://www.threads.com/@u/post/a', 'Sign up for the beta at example.com'],
    ['threads', 'https://www.threads.com/@u/post/b', 'Login streak: day 30'],
    ['threads', 'https://www.threads.com/@u/post/c', 'Join Instagram Live at 8pm'],
  ])('keeps a real %s caption that starts like a login prompt: %s', async (_p, url, caption) => {
    const page = `<head><meta property="og:title" content="Sam (&#064;u) on Threads"><meta property="og:description" content="${caption}"></head>`
    const s = stub({ [url]: html(page) })
    expect((await fetchPostMeta(url, { fetch: s.fetch })).caption).toBe(caption)
  })

  it('keeps a real TikTok oEmbed caption that starts like a login prompt', async () => {
    const s = stub({
      [TIKTOK]: html('blocked', 403),
      [OEMBED + encodeURIComponent(TIKTOK)]: json({ title: 'Login streak day 30', author_name: 'Pat', author_unique_id: 'pat.example' }),
    })
    expect((await fetchPostMeta(TIKTOK, { fetch: s.fetch })).caption).toBe('Login streak day 30')
  })

  it('drops the generic wall text that platforms serve instead of a caption', async () => {
    const url = 'https://www.threads.com/@u/post/a'
    const s = stub({ [url]: html('<head><meta property="og:title" content="Sam (&#064;u) on Threads"><meta property="og:description" content="Log in"></head>') })
    expect((await fetchPostMeta(url, { fetch: s.fetch })).caption).toBe('')
  })

  it('caps the author and caption length', async () => {
    const long = 'x'.repeat(5000)
    const s = stub({ 'https://www.threads.com/@u/post/a': html(`<head><meta property="og:title" content="${long} (@u) on Threads"><meta property="og:description" content="${long}"></head>`) })
    const meta = await fetchPostMeta('https://www.threads.com/@u/post/a', { fetch: s.fetch })
    expect(meta.caption).toHaveLength(2000)
    expect(meta.author.length).toBeLessThanOrEqual(200)
  })
})

describe('fetchPostMeta limits', () => {
  const url = 'https://www.instagram.com/p/a'
  const CAP = 512 * 1024
  const CHUNK = 16 * 1024
  const enc = new TextEncoder()

  /** A body that serves `head` first and then filler, counting what the reader pulled. */
  function bigBody(head: string, total: number) {
    const state = { sent: 0 }
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (state.sent >= total) return controller.close()
        const chunk = state.sent === 0 ? enc.encode(head.padEnd(CHUNK, ' ')) : enc.encode(' '.repeat(CHUNK))
        state.sent += chunk.length
        controller.enqueue(chunk)
      },
    })
    return { state, route: () => new Response(stream, { headers: { 'content-type': 'text/html' } }) }
  }

  const tags = '<head><meta property="og:title" content="Jane Example on Instagram: &quot;Cap test&quot;"><meta property="og:image" content="https://cdn.example/i.jpg">'

  it('truncates an oversized body, still reads the tags in it, and stops pulling near the cap', async () => {
    const body = bigBody(tags, 5 * 1024 * 1024)
    const s = stub({ [url]: body.route })
    const meta = await fetchPostMeta(url, { fetch: s.fetch })
    expect(meta).toMatchObject({ author: 'Jane Example', caption: 'Cap test', imageUrl: 'https://cdn.example/i.jpg' })
    // Streams pull ahead of the reader by a chunk or two. 5 MB would be 320 chunks.
    expect(body.state.sent).toBeLessThanOrEqual(CAP + 4 * CHUNK)
  })

  it('does not see tags that sit beyond the cap', async () => {
    const late = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode(' '.repeat(CAP + 10)))
        controller.enqueue(enc.encode(tags))
        controller.close()
      },
    })
    const s = stub({ [url]: () => new Response(late, { headers: { 'content-type': 'text/html' } }) })
    expect(await fetchPostMeta(url, { fetch: s.fetch })).toMatchObject({ author: '', caption: '', imageUrl: '' })
  })

  it('returns the failure when fetch never settles and ignores the abort signal', async () => {
    const hang: Fetcher = () => new Promise(() => {})
    const started = Date.now()
    expect(await fetchPostMeta(url, { fetch: hang, timeoutMs: 30 })).toEqual(failedFor(url, 'instagram'))
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('aborts the request signal when the deadline passes', async () => {
    let signal: AbortSignal | undefined
    const hang: Fetcher = (_url, init) => {
      signal = init.signal as AbortSignal
      return new Promise(() => {})
    }
    await fetchPostMeta(url, { fetch: hang, timeoutMs: 30 })
    expect(signal?.aborted).toBe(true)
  })

  it('times out a body that sends its first chunk and then stalls', async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode(tags))
      },
    })
    const s = stub({ [url]: () => new Response(stalled, { headers: { 'content-type': 'text/html' } }) })
    const started = Date.now()
    expect(await fetchPostMeta(url, { fetch: s.fetch, timeoutMs: 30 })).toEqual(failedFor(url, 'instagram'))
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('shares one deadline across redirect hops', async () => {
    const slow = (to: string): Route => () => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(null, { status: 302, headers: { location: to } })), 40))
    const s = stub({
      'https://www.instagram.com/a': slow('https://www.instagram.com/b'),
      'https://www.instagram.com/b': slow('https://www.instagram.com/c'),
      'https://www.instagram.com/c': html(fixture('instagram-reel')),
    })
    const started = Date.now()
    expect(await fetchPostMeta('https://www.instagram.com/a', { fetch: s.fetch, timeoutMs: 60 })).toEqual(failedFor('https://www.instagram.com/a', 'instagram'))
    expect(Date.now() - started).toBeLessThan(500)
    expect(s.urls()).not.toContain('https://www.instagram.com/c')
  })
})
