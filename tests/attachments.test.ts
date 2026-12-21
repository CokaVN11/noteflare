import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import {
  attachmentDownloadName,
  attachmentExportName,
  attachmentIdOf,
  attachmentBlobIds,
  attachmentIds,
  attachmentSize,
  attachmentThumbId,
  attachmentUrl,
  deleteAttachments,
  gridSource,
  loadGridImage,
  loadImage,
  rewriteAttachments,
  unusedAttachments,
  uploadAttachment,
} from '../src/lib/attachments'
import { ApiError } from '../src/lib/api'
import { markdownEntries } from '../src/lib/exportNotes'
import { emptyNote } from '../src/lib/noteModel'
import { MAX_ATTACHMENT_BYTES } from '../shared/types'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const ID_A = '11111111-2222-4333-8444-555555555555'
const ID_B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const bytes = (s: string) => new TextEncoder().encode(s)
const text = (b: Uint8Array) => new TextDecoder().decode(b)

describe('file attachments', () => {
  it('saves and exports under names that cannot leave their folder', () => {
    const file = (name: string) => ({ bytes: bytes(''), type: 'application/octet-stream', file: { name } })
    const saved = attachmentDownloadName(file('../../.ssh/evil key.pdf'))
    expect(saved).not.toMatch(/[\\/]|^\./)
    expect(saved.endsWith('evil key.pdf')).toBe(true)
    expect(attachmentDownloadName(file(''), 'notes')).toBe('notes')
    expect(attachmentDownloadName({ bytes: bytes(''), type: 'image/png' }, 'photo')).toBe('photo.png')
    expect(attachmentExportName(ID_A, file('../a/b.PDF'))).toBe(`${ID_A}.pdf`)
    expect(attachmentExportName(ID_A, file('no extension/..'))).toBe(`${ID_A}.bin`)
    expect(attachmentExportName(ID_A, { bytes: bytes(''), type: 'image/jpeg' })).toBe(`${ID_A}.jpg`)
  })
})

describe('attachment links', () => {
  const body = `![a](/api/blobs/${ID_A}) text ![b](/api/blobs/${ID_B.toUpperCase()}) ![a again](/api/blobs/${ID_A}) ![x](https://example.com/api/blobs/nope)`

  it('finds each attachment once', () => {
    expect(attachmentIds(body)).toEqual([ID_A, ID_B])
    expect(attachmentIds('no images')).toEqual([])
  })

  it('recognises only an exact attachment URL as an image source', () => {
    expect(attachmentIdOf(`/api/blobs/${ID_A}`)).toBe(ID_A)
    expect(attachmentIdOf(`https://evil.example/api/blobs/${ID_A}`)).toBeNull()
    expect(attachmentIdOf(`/api/blobs/${ID_A}/extra`)).toBeNull()
    expect(attachmentIdOf(undefined)).toBeNull()
  })

  it('rewrites links, leaving unknown ones alone', () => {
    expect(rewriteAttachments(`![a](/api/blobs/${ID_A}) ![b](/api/blobs/${ID_B})`, (id) => (id === ID_A ? 'a.png' : undefined))).toBe(
      `![a](a.png) ![b](/api/blobs/${ID_B})`,
    )
  })

  it('exports with paths relative to each note file', () => {
    const names = new Map([[ID_A, `${ID_A}.png`]])
    const files = markdownEntries(
      [
        { ...emptyNote(), title: 'Top', body: `![a](/api/blobs/${ID_A})` },
        { ...emptyNote(), title: 'Deep', labels: ['work/q4'], body: `![a](/api/blobs/${ID_A})` },
      ],
      'NoteFlare',
      names,
    )
    expect(text(files[0].data)).toContain(`![a](attachments/${ID_A}.png)`)
    expect(text(files[1].data)).toContain(`![a](../../attachments/${ID_A}.png)`)
  })
})

describe('attachment routes', () => {
  /** Just enough of an R2 bucket for the routes. */
  type Stored = { body: ArrayBuffer; contentType?: string; customMetadata?: Record<string, string> }
  const bucket = () => {
    const objects = new Map<string, Stored>()
    return {
      objects,
      put: async (key: string, body: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }) =>
        void objects.set(key, { body, contentType: opts?.httpMetadata?.contentType, customMetadata: opts?.customMetadata }),
      get: async (key: string) => {
        const o = objects.get(key)
        return o ? { body: o.body, size: o.body.byteLength, httpMetadata: { contentType: o.contentType }, customMetadata: o.customMetadata } : null
      },
      delete: async (key: string) => void objects.delete(key),
    }
  }
  // Local requests with DEV_USER_EMAIL stand in for a Cloudflare Access session.
  // An empty settings table: no saved Access setup.
  const DB = { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) }
  const env = (user: string, store?: ReturnType<typeof bucket>) =>
    ({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: user, ATTACHMENTS: store, DB }) as never
  const call = (e: never, method: string, id: string, body?: Uint8Array<ArrayBuffer>, type = 'image/png', headers: Record<string, string> = {}) =>
    worker.fetch(new Request(`http://localhost/api/blobs/${id}`, { method, body, headers: body ? { 'Content-Type': type, ...headers } : headers }) as never, e, {} as never)

  it('stores the uploaded bytes as they are and serves them back as an image, to their owner only', async () => {
    const store = bucket()
    const me = env('me@example.com', store)
    const put = await call(me, 'PUT', ID_A, bytes('PNGDATA'))
    expect(put.status).toBe(201)
    expect([...store.objects.keys()]).toEqual([`me@example.com/${ID_A}`])
    expect(text(new Uint8Array(store.objects.get(`me@example.com/${ID_A}`)!.body))).toBe('PNGDATA')

    const got = await call(me, 'GET', ID_A)
    expect(got.status).toBe(200)
    expect(got.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable')
    expect(got.headers.get('Content-Type')).toBe('image/png')
    expect(got.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(got.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
    expect(got.headers.get('Content-Disposition')).toBeNull()
    expect(text(new Uint8Array(await got.arrayBuffer()))).toBe('PNGDATA')

    expect((await call(env('other@example.com', store), 'GET', ID_A)).status).toBe(404)
    expect((await call(env('other@example.com', store), 'DELETE', ID_A)).status).toBe(204)
    expect(store.objects.size).toBe(1)

    expect((await call(me, 'DELETE', ID_A)).status).toBe(204)
    expect((await call(me, 'GET', ID_A)).status).toBe(404)
  })

  it('keeps the name and declared type of a file on the side and only ever serves it as a download', async () => {
    const store = bucket()
    const me = env('me@example.com', store)
    const name = encodeURIComponent('tax report ✓.pdf')
    expect((await call(me, 'PUT', ID_A, bytes('%PDF-1.7'), 'application/pdf', { 'X-File-Name': name })).status).toBe(201)
    const kept = store.objects.get(`me@example.com/${ID_A}`)!
    expect(kept.contentType).toBe('application/octet-stream')
    expect(kept.customMetadata).toEqual({ type: 'application/pdf', name: 'tax report ✓.pdf' })

    const got = await call(me, 'GET', ID_A)
    expect(got.headers.get('Content-Type')).toBe('application/octet-stream')
    expect(got.headers.get('Content-Disposition')).toBe(`attachment; filename*=UTF-8''${name}`)
    expect(got.headers.get('X-File-Name')).toBe(name)
    expect(got.headers.get('X-File-Type')).toBe('application/pdf')
    expect(got.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(got.headers.get('Content-Security-Policy')).toContain('sandbox')
    expect(text(new Uint8Array(await got.arrayBuffer()))).toBe('%PDF-1.7')
  })

  it('never serves a page or script as one, however it was uploaded', async () => {
    const store = bucket()
    const me = env('me@example.com', store)
    for (const type of ['image/svg+xml', 'text/html']) {
      expect((await call(me, 'PUT', ID_A, bytes('<svg onload=alert(1)>'), type, { 'X-File-Name': 'x.html' })).status).toBe(201)
      const got = await call(me, 'GET', ID_A)
      expect(got.headers.get('Content-Type')).toBe('application/octet-stream')
      expect(got.headers.get('Content-Disposition')).toContain('attachment')
    }
    expect((await call(me, 'PUT', ID_B, bytes('x'), 'image/webp; charset=binary')).status).toBe(201)
    expect((await call(me, 'GET', ID_B)).headers.get('Content-Type')).toBe('image/webp')

    // An object that somehow carries another type is still not served as one.
    store.objects.set(`me@example.com/${ID_A}`, { body: bytes('<html>').buffer as ArrayBuffer, contentType: 'text/html' })
    expect((await call(me, 'GET', ID_A)).headers.get('Content-Type')).toBe('application/octet-stream')
  })

  it('rejects bad ids, empty and oversized bodies', async () => {
    const me = env('me@example.com', bucket())
    expect((await call(me, 'PUT', 'not-an-id', bytes('x'))).status).toBe(400)
    expect((await call(me, 'PUT', ID_A)).status).toBe(400) // no body
    expect((await call(me, 'PUT', ID_A, new Uint8Array(0))).status).toBe(400)
    expect((await call(me, 'PUT', ID_A, new Uint8Array(MAX_ATTACHMENT_BYTES + 1))).status).toBe(413)
    expect((await call(me, 'PUT', ID_A, new Uint8Array(MAX_ATTACHMENT_BYTES))).status).toBe(201)
  })

  it('answers 501 when the deployment has no bucket, and stays locked without a session', async () => {
    expect((await call(env('me@example.com'), 'PUT', ID_A, bytes('x'))).status).toBe(501)
    expect((await call(env('me@example.com'), 'GET', ID_A)).status).toBe(501)
    expect((await call(env('', bucket()), 'GET', ID_A)).status).toBe(401)
  })
})

describe('why an image did not load', () => {
  const online = (v: boolean) => () => v
  const failing = (err: unknown, on = true) => ({ getBlob: () => Promise.reject(err), online: online(on) })
  const cache = () => {
    const kept = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }>()
    return {
      kept,
      get: async (id: string) => kept.get(id) ?? null,
      put: async (id: string, data: { bytes: Uint8Array<ArrayBuffer>; type: string }) => void kept.set(id, data),
      delete: async (ids: string[]) => ids.forEach((id) => kept.delete(id)),
    }
  }

  it('tells deleted, storage off, server errors and offline apart', async () => {
    const none = cache()
    await expect(loadImage(ID_A, { ...failing(new ApiError(404, { error: 'not_found' })), cache: none })).rejects.toMatchObject({ reason: 'deleted' })
    await expect(loadImage(ID_A, { ...failing(new ApiError(501, { error: 'attachments_disabled' })), cache: none })).rejects.toMatchObject({ reason: 'disabled' })
    await expect(loadImage(ID_A, { ...failing(new ApiError(500, null)), cache: none })).rejects.toMatchObject({ reason: 'network' })
    await expect(loadImage(ID_A, { ...failing(new TypeError('Failed to fetch'), false), cache: none })).rejects.toMatchObject({ reason: 'offline' })
    await expect(loadImage(ID_A, { ...failing(new TypeError('Failed to fetch'), true), cache: none })).rejects.toMatchObject({ reason: 'network' })
  })

  it('reports something that is not a displayable image as invalid, never keeps it, and loads a good image', async () => {
    const kept = cache()
    const serve = (blob: { bytes: Uint8Array<ArrayBuffer>; type: string; file?: { name: string } }) => ({ getBlob: () => Promise.resolve(blob), online: online(true), cache: kept })
    await expect(loadImage(ID_A, serve({ bytes: bytes('x'), type: 'application/pdf', file: { name: 'a.pdf' } }))).rejects.toMatchObject({ reason: 'invalid' })
    await expect(loadImage(ID_A, serve({ bytes: bytes('<svg>'), type: 'image/svg+xml' }))).rejects.toMatchObject({ reason: 'invalid' })
    expect(kept.kept.size).toBe(0)
    expect((await loadImage(ID_A, serve({ bytes: bytes('PNG'), type: 'image/png' }))).type).toBe('image/png')
    expect(kept.kept.get(ID_A)).toMatchObject({ type: 'image/png' })
  })

  it('serves an image seen once from the device, also offline, and replaces a damaged copy', async () => {
    const kept = cache()
    let requests = 0
    const fetched = () => ({ getBlob: async () => (requests++, { bytes: bytes('PNG-1'), type: 'image/png' }), online: online(true), cache: kept })
    const offline = { getBlob: () => Promise.reject(new TypeError('Failed to fetch')), online: online(false), cache: kept }
    await expect(loadImage(ID_A, offline)).rejects.toMatchObject({ reason: 'offline' })
    expect(text((await loadImage(ID_A, fetched())).bytes)).toBe('PNG-1')
    expect(text((await loadImage(ID_A, fetched())).bytes)).toBe('PNG-1')
    expect(requests).toBe(1)
    expect(text((await loadImage(ID_A, offline)).bytes)).toBe('PNG-1')

    kept.kept.set(ID_A, { bytes: bytes('junk'), type: 'text/html' }) // a damaged copy
    expect(text((await loadImage(ID_A, fetched())).bytes)).toBe('PNG-1')
    expect(requests).toBe(2)
  })
})

describe('attachment links with a size fragment', () => {
  const plain = `/api/blobs/${ID_A}`

  it('reads the same id with and without the fragment, and rejects other paths', () => {
    expect(attachmentIdOf(`${plain}#w=800&h=600`)).toBe(ID_A)
    expect(attachmentIdOf(plain)).toBe(ID_A)
    expect(attachmentIdOf(`${plain}#w=800&h=600&t=abc`)).toBe(ID_A)
    expect(attachmentIdOf(`/api/blobs/${ID_A}/extra#w=1`)).toBeNull()
  })

  it('reads the size only when both sides are valid whole numbers', () => {
    expect(attachmentSize(`${plain}#w=800&h=600`)).toEqual({ w: 800, h: 600 })
    expect(attachmentSize(`${plain}#h=600&w=800&t=abc`)).toEqual({ w: 800, h: 600 })
    for (const bad of [plain, `${plain}#w=0&h=600`, `${plain}#w=abc&h=1`, `${plain}#w=800`, `${plain}#w=1.5&h=2`, `${plain}#w=100001&h=2`])
      expect(attachmentSize(bad)).toBeNull()
  })

  it('round-trips through attachmentUrl', () => {
    const url = attachmentUrl(ID_A, { w: 800, h: 600 })
    expect(attachmentIdOf(url)).toBe(ID_A)
    expect(attachmentSize(url)).toEqual({ w: 800, h: 600 })
    expect(attachmentUrl(ID_A)).toBe(plain)
  })

  it('lists, rewrites, cleans up and exports the same with or without it', () => {
    const body = `![a](${plain}#w=800&h=600)\n![b](/api/blobs/${ID_B})\n![a again](${plain})`
    expect(attachmentIds(body)).toEqual([ID_A, ID_B])
    expect(rewriteAttachments(`![a](${plain}#w=800&h=600)`, () => 'a.png')).toBe('![a](a.png)')
    const unused = (deleted: string, other: string) => {
      const used = new Set(attachmentIds(other))
      return attachmentIds(deleted).filter((id) => !used.has(id))
    }
    expect(unused(`![a](${plain}#w=1&h=1)`, `![a](${plain})`)).toEqual([])
    expect(unused(`![a](${plain})`, `![a](${plain}#w=1&h=1)`)).toEqual([])
    expect(unused(`![a](${plain}#w=1&h=1)`, 'nothing')).toEqual([ID_A])
    const file = markdownEntries([{ ...emptyNote(), title: 'N', body: `![a](${plain}#w=800&h=600)` }], 'NoteFlare', new Map([[ID_A, 'x.png']]))
    expect(text(file[0].data)).toContain('![a](attachments/x.png)')
  })
})

describe('thumbnails', () => {
  /** A server and a device cache that only remember what they were given. */
  const world = () => {
    const server = new Map<string, Blob>()
    const device = new Map<string, string>()
    const names = new Map<string, string | undefined>()
    return {
      server,
      names,
      device,
      failPut: (_id: string) => false,
      deps(info: { size?: { w: number; h: number }; thumb?: { bytes: Uint8Array<ArrayBuffer>; type: string } } | Error) {
        return {
          putBlob: async (id: string, data: Blob, opts?: { fileName?: string }) => {
            if (this.failPut(id)) throw new ApiError(500, null)
            server.set(id, data)
            names.set(id, opts?.fileName)
          },
          deleteBlob: async (id: string) => void server.delete(id),
          inspect: async () => {
            if (info instanceof Error) throw info
            return info
          },
          cache: {
            put: async (id: string, _data: { bytes: Uint8Array<ArrayBuffer>; type: string }, kind: string) => void device.set(id, kind),
            delete: async (ids: string[]) => ids.forEach((id) => device.delete(id)),
          },
        }
      },
    }
  }
  const photo = () => new File([bytes('FULL-IMAGE')], 'holiday.png', { type: 'image/png' })
  const srcOf = (markdown: string) => /\]\((.*)\)$/.exec(markdown)![1]
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it('stores the image and its thumbnail as two blobs and names the thumbnail in the link', async () => {
    const w = world()
    const src = srcOf(await uploadAttachment(photo(), undefined, w.deps({ size: { w: 800, h: 600 }, thumb: { bytes: bytes('SMALL'), type: 'image/webp' } })))
    const id = attachmentIdOf(src)!
    const thumb = attachmentThumbId(src)!
    expect(thumb).not.toBe(id)
    expect([...w.server.keys()].sort()).toEqual([id, thumb].sort())
    expect(attachmentSize(src)).toEqual({ w: 800, h: 600 })
    expect(await w.server.get(id)!.text()).toBe('FULL-IMAGE')
    expect(w.server.get(id)!.type).toBe('image/png')
    const small = w.server.get(thumb)!
    expect(small.type).toBe('image/webp')
    expect(await small.text()).toBe('SMALL')
    expect(w.names.get(id)).toBeUndefined() // an image keeps no name on the server
    // Both are on the device from now on, the thumbnail as one that is always kept.
    expect(w.device.get(id)).toBe('full')
    expect(w.device.get(thumb)).toBe('thumb')
  })

  it('still gives a working link when the thumbnail cannot be made or stored', async () => {
    const cases = [world(), world(), world()]
    cases[2].failPut = (id) => cases[2].server.size > 0 && !cases[2].server.has(id) // the second blob fails
    const links = [
      await uploadAttachment(photo(), undefined, cases[0].deps(new Error('no canvas'))),
      await uploadAttachment(photo(), undefined, cases[1].deps({ size: { w: 100, h: 50 } })),
      await uploadAttachment(photo(), undefined, cases[2].deps({ size: { w: 800, h: 600 }, thumb: { bytes: bytes('SMALL'), type: 'image/webp' } })),
    ]
    for (const [i, link] of links.entries()) {
      const src = srcOf(link)
      const id = attachmentIdOf(src)!
      expect(attachmentThumbId(src)).toBeNull()
      expect([...cases[i].server.keys()]).toEqual([id])
      expect(gridSource(src)).toEqual({ id, kind: 'full', full: id })
    }
  })

  it('uploads any other file with its name and makes a download link, with no thumbnail', async () => {
    const w = world()
    const pdf = new File([bytes('%PDF')], 'tax [report].pdf', { type: 'application/pdf' })
    const link = await uploadAttachment(pdf, undefined, w.deps({}))
    expect(link).toMatch(/^\[tax  report \.pdf \(4 B\)\]\(\/api\/blobs\/[0-9a-f-]{36}\)$/)
    expect([...w.server.keys()]).toEqual([attachmentIdOf(srcOf(link))])
    expect(w.names.get([...w.server.keys()][0])).toBe('tax [report].pdf')
    expect(w.device.size).toBe(0) // only images are kept on the device
  })

  it('refuses a file over the size limit before sending anything', async () => {
    const w = world()
    const big = new File([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)], 'big.bin')
    await expect(uploadAttachment(big, undefined, w.deps({}))).rejects.toMatchObject({ reason: 'size' })
    expect(w.server.size).toBe(0)
  })

  it('uses the full image for a link without a thumbnail, or whose thumbnail is gone', async () => {
    const plain = `/api/blobs/${ID_A}`
    expect(gridSource(plain)).toEqual({ id: ID_A, kind: 'full', full: ID_A })
    expect(gridSource(`${plain}#w=8&h=6`)).toEqual({ id: ID_A, kind: 'full', full: ID_A })
    expect(gridSource(`${plain}#w=8&h=6&t=not-an-id`)).toEqual({ id: ID_A, kind: 'full', full: ID_A })
    expect(gridSource(`${plain}#w=8&h=6&t=${ID_B}`)).toEqual({ id: ID_B, kind: 'thumb', full: ID_A })
    expect(gridSource('https://example.com/a.png')).toBeNull()
    expect(attachmentUrl(ID_A, { w: 8, h: 6 }, ID_B)).toBe(`${plain}#w=8&h=6&t=${ID_B}`)
    expect(attachmentUrl(ID_A, undefined, ID_B)).toBe(`${plain}#t=${ID_B}`)

    const stored = new Map([
      [ID_A, { bytes: bytes('FULL'), type: 'image/png' }],
      [ID_B, { bytes: bytes('SMALL'), type: 'image/webp' }],
    ])
    const deps = {
      getBlob: async (id: string) => stored.get(id) ?? Promise.reject(new ApiError(404, null)),
      online: () => true,
      cache: { get: async () => null, put: async () => {}, delete: async () => {} },
    }
    expect(text((await loadGridImage(`${plain}#t=${ID_B}`, deps)).bytes)).toBe('SMALL')
    expect(text((await loadGridImage(plain, deps)).bytes)).toBe('FULL')
    stored.delete(ID_B)
    expect(text((await loadGridImage(`${plain}#t=${ID_B}`, deps)).bytes)).toBe('FULL')
  })

  it('deletes the image and its thumbnail with the last note that uses the image, not before', async () => {
    const w = world()
    w.server.set(ID_A, bytes('full'))
    w.server.set(ID_B, bytes('thumb'))
    w.device.set(ID_A, 'full')
    w.device.set(ID_B, 'thumb')
    const body = `![a](/api/blobs/${ID_A}#w=800&h=600&t=${ID_B})`
    expect(attachmentBlobIds(body)).toEqual([ID_A, ID_B])
    expect(attachmentIds(body)).toEqual([ID_A]) // exports carry the full image only

    expect(unusedAttachments([body], [`a copy: ${body}`])).toEqual([])
    expect(unusedAttachments([body], [`![a](/api/blobs/${ID_A})`])).toEqual([ID_B])
    const unused = unusedAttachments([body, body], ['another note'])
    expect(unused).toEqual([ID_A, ID_B])
    deleteAttachments(unused, w.deps({}))
    await settle()
    expect(w.server.size).toBe(0)
    expect(w.device.size).toBe(0)
  })
})
