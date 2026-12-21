import { describe, expect, it } from 'vitest'
import { decodeEntities, scanHead } from '../worker/posts/html'

describe('decodeEntities', () => {
  it('decodes named, decimal and hex entities', () => {
    expect(decodeEntities('a &amp; b &quot;c&quot; &#039;d&#039; &#064;e &#x2022; f &hellip;')).toBe('a & b "c" \'d\' @e • f …')
  })

  it('decodes once: &amp;lt; is the text "&lt;"', () => {
    expect(decodeEntities('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;')
  })

  it('leaves unknown, invalid and prototype-named entities untouched', () => {
    expect(decodeEntities('&nope; &#0; &#xD800; &#99999999; &valueOf; &toString;')).toBe('&nope; &#0; &#xD800; &#99999999; &valueOf; &toString;')
  })
})

describe('scanHead', () => {
  it('reads property= and name= tags, the first one for a key wins', () => {
    const { meta } = scanHead(
      `<head><meta property="og:type" content="a"/><meta property="og:type" content="b"/><meta name="twitter:image" content="c"/><meta name="og:locale" content="en_US"/></head>`,
    )
    expect(meta).toMatchObject({ 'og:type': 'a', 'twitter:image': 'c', 'og:locale': 'en_US' })
  })

  it('decodes the content and keeps ">" inside a quoted value', () => {
    const { meta } = scanHead(`<meta property="og:title" content="a &gt; b &amp; c > d &#064;x">`)
    expect(meta['og:title']).toBe('a > b & c > d @x')
  })

  it('accepts single-quoted, unquoted and uppercase attributes', () => {
    const { meta } = scanHead(`<META PROPERTY='og:title' CONTENT='single'><meta property=og:image content=https://x.test/i.jpg>`)
    expect(meta).toMatchObject({ 'og:title': 'single', 'og:image': 'https://x.test/i.jpg' })
  })

  it('ignores tags inside comments, scripts and styles, and stops at </head>', () => {
    const { meta } = scanHead(
      `<head><!-- <meta property="og:a" content="comment"> -->
       <script>var s = '<meta property="og:b" content="script"></head>';</script>
       <STYLE>a>b{}</STYLE><meta property="og:c" content="real"></head>
       <body><meta property="og:d" content="body"></body>`,
    )
    expect(meta).toEqual({ 'og:c': 'real' })
  })

  it('reads the title, decoded and with whitespace collapsed', () => {
    expect(scanHead('<head><title>\n  Hello &amp;\n  world </title></head>').title).toBe('Hello & world')
  })

  it('survives truncated and malformed input without throwing', () => {
    expect(scanHead('<head><meta property="og:title" content="cut off').meta).toEqual({})
    expect(scanHead('<head><script>never closed <meta property="og:a" content="x">').meta).toEqual({})
    expect(scanHead('<<<>>> < meta <meta> <meta content> <title>').title).toBe('')
    expect(scanHead('').meta).toEqual({})
  })

  it('is not thrown off by İ, whose lowercase form is longer', () => {
    const { meta } = scanHead(`<script>İİİİİİ</script><meta property="og:title" content="ok">`)
    expect(meta['og:title']).toBe('ok')
  })
})
