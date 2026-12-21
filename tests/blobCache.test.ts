import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../src/lib/api'
import { deleteAttachments, loadImage } from '../src/lib/attachments'
import { createBlobCache } from '../src/lib/blobCache'

const ID_A = '11111111-2222-4333-8444-555555555555'
let n = 0
const fresh = (maxFullBytes?: number) => createBlobCache(`blobs-test-${n++}`, { maxFullBytes })
const blob = (size: number, fill = 1) => ({ bytes: new Uint8Array(size).fill(fill), type: 'image/png' })
const text = (b: Uint8Array) => new TextDecoder().decode(b)

describe('on-device attachment cache', () => {
  it('serves a cached image without a request, also offline', async () => {
    const cache = fresh()
    const image = { bytes: new TextEncoder().encode('PNG-data'), type: 'image/png' }
    let requests = 0
    const online = {
      getBlob: async () => {
        requests++
        return image
      },
      online: () => true,
      cache,
    }
    const offline = { getBlob: () => Promise.reject(new TypeError('Failed to fetch')), online: () => false, cache }

    await expect(loadImage(ID_A, offline)).rejects.toMatchObject({ reason: 'offline' })
    expect(text((await loadImage(ID_A, online)).bytes)).toBe('PNG-data')
    expect(requests).toBe(1)
    expect(text((await loadImage(ID_A, online)).bytes)).toBe('PNG-data')
    expect(requests).toBe(1)
    expect(text((await loadImage(ID_A, offline)).bytes)).toBe('PNG-data')
    expect(await cache.get(ID_A)).toEqual(image)
  })

  it('does not keep what is not an image, and replaces a damaged copy', async () => {
    const cache = fresh()
    const html = { bytes: new TextEncoder().encode('<html>'), type: 'text/html' }
    await expect(loadImage(ID_A, { getBlob: async () => html, online: () => true, cache })).rejects.toMatchObject({ reason: 'invalid' })
    expect(await cache.get(ID_A)).toBeNull()

    await cache.put(ID_A, html, 'full')
    const good = { bytes: new TextEncoder().encode('PNG'), type: 'image/png' }
    await loadImage(ID_A, { getBlob: async () => good, online: () => true, cache })
    expect(await cache.get(ID_A)).toEqual(good)
  })

  it('evicts the least recently used full images past the cap and always keeps thumbnails', async () => {
    const cache = fresh(100)
    await cache.put('thumb-1', blob(60), 'thumb')
    await cache.put('thumb-2', blob(60), 'thumb')
    await cache.put('a', blob(40), 'full')
    await cache.put('b', blob(40), 'full')
    expect(await cache.get('a')).not.toBeNull() // a is now more recent than b
    await cache.put('c', blob(40), 'full')
    expect(await cache.get('b')).toBeNull()
    expect(await cache.get('a')).not.toBeNull()
    expect(await cache.get('c')).not.toBeNull()

    await cache.put('d', blob(90), 'full') // needs both others out
    expect(await cache.get('a')).toBeNull()
    expect(await cache.get('c')).toBeNull()
    expect(await cache.get('d')).not.toBeNull()

    await cache.put('too-big', blob(101), 'full')
    expect(await cache.get('too-big')).toBeNull()
    expect(await cache.get('d')).not.toBeNull()

    // Thumbnails are over the cap on their own and were never touched.
    expect((await cache.get('thumb-1'))?.bytes.byteLength).toBe(60)
    expect((await cache.get('thumb-2'))?.bytes.byteLength).toBe(60)
  })

  it('forgets deleted attachments, and everything on sign-out', async () => {
    const cache = fresh()
    await cache.put('full', blob(8), 'full')
    await cache.put('thumb', blob(4), 'thumb')
    await cache.put('other', blob(4), 'thumb')
    deleteAttachments(['full', 'thumb'], { deleteBlob: () => Promise.reject(new ApiError(500, null)), cache })
    await expect.poll(() => cache.get('full')).toBeNull()
    expect(await cache.get('thumb')).toBeNull()
    expect(await cache.get('other')).not.toBeNull()

    await cache.destroy()
    expect(await cache.get('other')).toBeNull()
    const reopened = createBlobCache(`blobs-test-${n - 1}`)
    expect(await reopened.get('other')).toBeNull()
  })
})
