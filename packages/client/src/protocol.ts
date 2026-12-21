/**
 * The NoteFlare wire protocol: request/response shapes of the HTTP API.
 * Shared by the Worker, the web app and third-party clients.
 * Notes travel as plain JSON. The server stores and can read them.
 */

export const NOTE_COLORS = ['default', 'sand', 'sage', 'sky', 'lilac', 'rose', 'clay', 'slate'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

/** What a note says: the part a user edits. */
export interface NoteContent {
  title: string
  body: string
  color: NoteColor
  labels: string[]
  /** When to remind (ms since epoch); absent = no reminder. */
  reminder?: number
  /** Original creation date (ms) of a note imported from another app. */
  importedCreatedAt?: number
  /** Original last-edit date (ms) of an imported note; dropped on its first edit here. */
  importedUpdatedAt?: number
  /**
   * Top-level fields this version doesn't know (written by a newer app), kept as they are
   * so saving the note doesn't delete them. Not shown anywhere.
   */
  extra?: Record<string, unknown>
}

/** The dates to show for a note: the original ones for an imported note. */
export function noteDates(n: NoteContent & { createdAt: number; updatedAt: number }): { createdAt: number; updatedAt: number } {
  return { createdAt: n.importedCreatedAt ?? n.createdAt, updatedAt: n.importedUpdatedAt ?? n.updatedAt }
}

/** A date field as the server stores it: a positive timestamp, or nothing. */
export const isTimestamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** A note as the server stores and returns it. */
export interface NoteRecord extends NoteContent {
  id: string
  pinned: boolean
  archived: boolean
  trashedAt: number | null
  position: number
  version: number
  createdAt: number
  updatedAt: number
}

export interface PutNoteBody extends NoteContent {
  pinned: boolean
  archived: boolean
  trashedAt: number | null
  position: number
  /** Version the client is editing; 0 = new note. */
  baseVersion: number
}

/**
 * Size limits the server enforces. The body limit is in UTF-16 characters and stays
 * above what the importer accepts, so an imported note is never rejected on upload.
 */
export const NOTE_LIMITS = { title: 1_000, body: 400_000, labels: 100, label: 200, extra: 65_536 } as const

export interface MeResponse {
  email: string
  /** How this request was authenticated. */
  auth: 'session' | 'token'
  /** What the caller may do: a session or write token can change notes; a read token can only read. */
  scope: TokenScope
  /** True when this deployment has storage for attachments (an R2 bucket). */
  attachments: boolean
}

// ---------------------------------------------------------------- API tokens

export type TokenScope = 'read' | 'write'

/** A personal access token as listed in the web app (the secret itself is shown only once). */
export interface ApiToken {
  id: string
  name: string
  /** First characters of the token, to recognise it, e.g. "nf_3fK9qa". */
  prefix: string
  scope: TokenScope
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number | null
}

export interface CreateTokenBody {
  name: string
  scope: TokenScope
  /** Days until the token stops working; null = never expires. */
  expiresInDays: number | null
}

export interface CreateTokenResponse {
  /** The secret. Shown once; only its SHA-256 hash is stored. */
  token: string
  info: ApiToken
}

export const TOKEN_PREFIX = 'nf_'
export const MAX_TOKENS_PER_USER = 25

export interface BatchNoteItem extends Omit<PutNoteBody, 'baseVersion'> {
  id: string
}

export interface BatchResult {
  /** Notes created (ids that already exist are skipped). */
  created: { id: string; version: number; createdAt: number; updatedAt: number }[]
  skipped: string[]
}

/** Save a shared social post (Instagram, Facebook, TikTok, Threads) as a note. */
export interface SavePostBody {
  /** The post link, as shared. */
  url: string
  /** Caption used when the page yields none, e.g. the text an iOS share sheet sends along with the link. */
  text?: string
}

/** The saved note; `created` is false when this post was already saved and that note is returned instead. */
export interface SavePostResponse extends NoteRecord {
  created: boolean
}

export const POST_LIMITS = { url: 2_048, text: 10_000 } as const

// ---------------------------------------------------------------- semantic search

/** A note that matches a search by meaning. `score` is cosine similarity, higher is closer. */
export interface SearchHit {
  id: string
  score: number
}

/**
 * `available` is false when this deployment has no Workers AI binding or Workers AI failed:
 * the request still succeeds, with no results, and clients fall back to matching text.
 */
export interface SearchResponse {
  results: SearchHit[]
  available: boolean
}

/** One batch of notes embedded; `remaining` is how many still wait. Call again until it is 0. */
export interface ReindexResponse {
  indexed: number
  remaining: number
  available: boolean
}

export const SEARCH_LIMITS = { query: 500, results: 50, defaultResults: 20 } as const

/** Per-request limits for batch import (D1 Free: at most 50 queries per Worker invocation). */
export const BATCH_MAX_NOTES = 40
export const BATCH_MAX_BYTES = 8 * 1024 * 1024

// ---------------------------------------------------------------- attachments

/** Largest file a note can carry. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
/** Image types clients show inside a note; any other attachment is only ever offered as a download. */
export const ATTACHMENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'] as const
