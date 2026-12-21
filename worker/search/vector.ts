/**
 * Vector math for semantic search. Embeddings are stored L2-normalized as float32
 * BLOBs, so the cosine similarity of two notes is a plain dot product.
 */

/** What a database driver hands back for a BLOB: D1 gives one number per byte, node:sqlite a Uint8Array. */
export type BlobBytes = ArrayBuffer | ArrayBufferView | ArrayLike<number>

export function normalize(v: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(v)
  let norm = 0
  for (const x of out) norm += x * x
  norm = Math.sqrt(norm) || 1
  for (let i = 0; i < out.length; i++) out[i] /= norm
  return out
}

/** Float32Array to the ArrayBuffer D1 stores as a BLOB. */
export const encode = (v: Float32Array): ArrayBuffer => v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer

export function decode(blob: BlobBytes): Float32Array {
  // Always copy the bytes: a Uint8Array from a driver may be a view into a larger buffer, at an offset that is not a multiple of 4.
  const bytes =
    blob instanceof ArrayBuffer
      ? new Uint8Array(blob.slice(0))
      : ArrayBuffer.isView(blob)
        ? new Uint8Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength))
        : Uint8Array.from(blob)
  return new Float32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 4))
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/**
 * The `limit` rows most similar to `query`, best first, with a score of at least `minScore`.
 * A row whose length differs from the query's (a vector from another model, or an empty
 * "nothing to embed" marker) is not comparable and never matches.
 */
export function rank(
  query: Float32Array,
  rows: { id: string; vec: BlobBytes }[],
  limit: number,
  minScore: number,
): { id: string; score: number }[] {
  const scored: { id: string; score: number }[] = []
  for (const r of rows) {
    const v = decode(r.vec)
    if (v.length !== query.length) continue
    const score = dot(query, v)
    if (score >= minScore) scored.push({ id: r.id, score })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
}
