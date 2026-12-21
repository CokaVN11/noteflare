import { useEffect, useState } from 'react'
import type { SearchHit } from '../../shared/types'
import { api } from './api'

/** Shortest query worth an embedding, and how long the search box must rest before one is asked for. */
const MIN_CHARS = 2
const REST_MS = 350
const GIVE_UP_MS = 8000

/**
 * Notes that match `query` by meaning, asked of the server. Quiet by design: offline, signed out, a
 * deployment without Workers AI or a slow or failing request all give no hits and no error, so the
 * list keeps showing what the local text match found. `pending` is true while an answer may still arrive.
 */
export function useSemanticHits(query: string): { hits: SearchHit[]; pending: boolean } {
  const q = query.trim()
  const [answer, setAnswer] = useState<{ q: string; hits: SearchHit[] } | null>(null)
  const wanted = q.length >= MIN_CHARS && navigator.onLine !== false

  useEffect(() => {
    if (!wanted) return
    const ctrl = new AbortController()
    const settle = (hits: SearchHit[]) => !ctrl.signal.aborted && setAnswer({ q, hits })
    const timer = window.setTimeout(() => {
      const giveUp = window.setTimeout(() => ctrl.abort(), GIVE_UP_MS)
      api
        .search(q, ctrl.signal)
        .then((r) => settle(r.available ? r.results : []))
        .catch(() => settle([]))
        .finally(() => window.clearTimeout(giveUp))
    }, REST_MS)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [q, wanted])

  const current = answer?.q === q
  return { hits: wanted && current ? answer.hits : [], pending: wanted && !current }
}

/**
 * The notes to show after the ones the text match found: semantic hits that are in this folder, not
 * already shown, and still in the local copy, in the order the server ranked them.
 */
export function relatedNotes<T extends { id: string }>(
  hits: readonly SearchHit[],
  shown: readonly T[],
  byId: ReadonlyMap<string, T>,
  inFolder: (n: T) => boolean,
): T[] {
  const seen = new Set(shown.map((n) => n.id))
  const out: T[] = []
  for (const { id } of [...hits].sort((a, b) => b.score - a.score)) {
    const n = byId.get(id)
    if (n && !seen.has(id) && inFolder(n)) {
      seen.add(id)
      out.push(n)
    }
  }
  return out
}
