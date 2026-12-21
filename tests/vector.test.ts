import { describe, expect, it } from 'vitest'
import { decode, dot, encode, normalize, rank } from '../worker/search/vector'

/** What each driver returns for a BLOB holding these floats. */
const asD1 = (v: Float32Array) => Array.from(new Uint8Array(encode(v))) // D1: one number per byte
const asSqlite = (v: Float32Array) => new Uint8Array(encode(v)) // node:sqlite: a Uint8Array

describe('normalize', () => {
  it('gives unit length, so a dot product is a cosine', () => {
    const v = normalize([3, 4])
    expect([...v]).toEqual([expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)])
    expect(dot(v, v)).toBeCloseTo(1, 6)
  })

  it('leaves a zero vector finite', () => {
    expect([...normalize([0, 0])]).toEqual([0, 0])
  })
})

describe('decode', () => {
  it('reads the same floats from an ArrayBuffer, a number[] (D1) and a Uint8Array (node:sqlite)', () => {
    const v = normalize([1, 2, 3])
    expect([...decode(encode(v))]).toEqual([...v])
    expect([...decode(asD1(v))]).toEqual([...v])
    expect([...decode(asSqlite(v))]).toEqual([...v])
  })

  it('reads a Uint8Array that is a view into a bigger buffer at an offset that is not a multiple of 4', () => {
    const v = normalize([1, 2, 3])
    const big = new Uint8Array(3 + 12 + 5)
    big.set(new Uint8Array(encode(v)), 3)
    expect([...decode(big.subarray(3, 15))]).toEqual([...v])
  })

  it('reads an empty BLOB as an empty vector', () => {
    expect(decode(new ArrayBuffer(0)).length).toBe(0)
    expect(decode([]).length).toBe(0)
  })
})

describe('rank', () => {
  const q = normalize([1, 0])
  const rows = [
    { id: 'orthogonal', vec: asD1(normalize([0, 1])) },
    { id: 'close', vec: asSqlite(normalize([1, 0.1])) },
    { id: 'diagonal', vec: encode(normalize([1, 1])) },
  ]

  it('orders by similarity, best first', () => {
    expect(rank(q, rows, 10, -1).map((r) => r.id)).toEqual(['close', 'diagonal', 'orthogonal'])
  })

  it('drops rows below the minimum score and keeps the score of the rest', () => {
    const hits = rank(q, rows, 10, 0.5)
    expect(hits.map((r) => r.id)).toEqual(['close', 'diagonal'])
    expect(hits[1].score).toBeCloseTo(Math.SQRT1_2, 6)
  })

  it('keeps at most `limit` rows', () => {
    expect(rank(q, rows, 1, 0.5).map((r) => r.id)).toEqual(['close'])
  })

  it('never matches a vector of another length: another model, or the empty marker', () => {
    const odd = [{ id: 'other-model', vec: asD1(normalize([1, 0, 0])) }, { id: 'empty', vec: new ArrayBuffer(0) }]
    expect(rank(q, odd, 10, -1)).toEqual([])
  })
})
