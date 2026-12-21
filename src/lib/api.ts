import type {
  ApiToken,
  BatchNoteItem,
  BatchResult,
  CreateTokenBody,
  CreateTokenResponse,
  MeResponse,
  NoteRecord,
  PutNoteBody,
  SearchResponse,
} from '../../shared/types'
import type { VersionInfo } from '../../shared/release'
import type { PushSubscriptionBody } from '../../shared/push'

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`API ${status}`)
  }
}

/**
 * Network failures (offline) surface as a plain TypeError from fetch;
 * everything the server answered surfaces as ApiError.
 */
async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    // An expired Cloudflare Access session answers with a redirect to the login
    // page. Don't follow it (it would fail as a CORS error and look like "offline").
    redirect: 'manual',
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (res.type === 'opaqueredirect') throw new ApiError(401, null)
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, body)
  return body as T
}

/** Binary requests (attachments). GETs may use the HTTP cache: the bytes for an id never change. */
async function raw(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin', redirect: 'manual', ...init })
  if (res.type === 'opaqueredirect') throw new ApiError(401, null)
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null))
  return res
}

export interface PutBlobOptions {
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
  /** Name of a file that is not an image, kept with it so a download has the right name. */
  fileName?: string
}

/** A downloaded attachment: its bytes and type, and for a file that is not an image, the name it was uploaded under. */
export interface DownloadedBlob {
  bytes: Uint8Array<ArrayBuffer>
  type: string
  file?: { name: string }
}

const decodeName = (v: string) => {
  try {
    return decodeURIComponent(v)
  } catch {
    return v
  }
}

/** Upload with progress and cancel, which fetch can't do. Network failures are TypeErrors, as with fetch. */
function putBlobWithProgress(id: string, file: Blob, { onProgress, signal, fileName }: PutBlobOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException('Aborted', 'AbortError')
    if (signal?.aborted) return reject(aborted())
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `/api/blobs/${id}`)
    xhr.withCredentials = true
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    if (fileName) xhr.setRequestHeader('X-File-Name', encodeURIComponent(fileName))
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve()
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // not JSON
      }
      reject(new ApiError(xhr.status, body))
    }
    xhr.onerror = () => reject(new TypeError('Network error'))
    xhr.onabort = () => reject(aborted())
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(file)
  })
}

/** First-run setup of the Cloudflare Access login (no sign-in yet). */
export interface SetupInfo {
  needed: boolean
  host?: string
  emails?: string
  tokenUrl?: string
}

export const api = {
  setupInfo: () => req<SetupInfo>('/setup'),
  setup: (token: string, emails: string) =>
    req<{ ok: true; teamDomain: string }>('/setup', { method: 'POST', body: JSON.stringify({ token, emails }) }),
  me: () => req<MeResponse>('/me'),
  startUpdate: () => req<{ ok: true }>('/update', { method: 'POST', body: '{}' }),
  version: (refresh = false) => req<VersionInfo>(refresh ? '/version?refresh=1' : '/version'),
  listNotes: (since = 0) => req<NoteRecord[]>(`/notes?since=${since}`),
  noteIndex: () => req<{ id: string; version: number }[]>('/notes/index'),
  putNote: (id: string, body: PutNoteBody) =>
    req<NoteRecord>(`/notes/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  createNotes: (notes: BatchNoteItem[]) =>
    req<BatchResult>('/notes/batch', { method: 'POST', body: JSON.stringify({ notes }) }),
  deleteNote: (id: string) => req<void>(`/notes/${id}`, { method: 'DELETE' }),
  pushKey: () => req<{ publicKey: string }>('/push/key'),
  putPushSubscription: (body: PushSubscriptionBody) => req<{ reminders: number }>('/push/subscription', { method: 'PUT', body: JSON.stringify(body) }),
  removePushSubscription: (endpoint: string) => req<void>('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }),
  search: (q: string, signal?: AbortSignal) => req<SearchResponse>(`/search?q=${encodeURIComponent(q)}`, { signal }),
  listTokens: () => req<ApiToken[]>('/tokens'),
  createToken: (body: CreateTokenBody) =>
    req<CreateTokenResponse>('/tokens', { method: 'POST', body: JSON.stringify(body) }),
  revokeToken: (id: string) => req<void>(`/tokens/${id}`, { method: 'DELETE' }),
  putBlob: (id: string, file: Blob, opts?: PutBlobOptions) =>
    opts
      ? putBlobWithProgress(id, file, opts)
      : raw(`/blobs/${id}`, { method: 'PUT', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } }).then(() => undefined),
  getBlob: async (id: string): Promise<DownloadedBlob> => {
    const res = await raw(`/blobs/${id}`)
    const name = res.headers.get('X-File-Name')
    const type = res.headers.get('X-File-Type') ?? res.headers.get('Content-Type')?.split(';')[0].trim() ?? 'application/octet-stream'
    return { bytes: new Uint8Array(await res.arrayBuffer()), type, ...(name ? { file: { name: decodeName(name) } } : {}) }
  },
  deleteBlob: (id: string) => raw(`/blobs/${id}`, { method: 'DELETE' }).then(() => undefined),
}
