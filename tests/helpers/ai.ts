/**
 * A stand-in for the Workers AI binding with deterministic embeddings, so tests can assert ranking
 * without the network. A text's vector counts how often each concept's words appear in it (in English
 * and Vietnamese), plus a little hashed noise per word so unrelated texts do not collide.
 */
const CONCEPTS = [
  ['coffee', 'caffeine', 'cà phê', 'espresso'],
  ['sleep', 'giấc ngủ', 'ngủ', 'insomnia'],
  ['dog', 'chó', 'puppy'],
  ['tax', 'thuế', 'invoice'],
]
const NOISE = 6

const words = (text: string) => text.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []

export function fakeEmbedding(text: string): number[] {
  const lower = text.toLowerCase().normalize('NFC')
  const v = CONCEPTS.map((group) => group.reduce((n, w) => n + lower.split(w).length - 1, 0))
  const noise = new Array<number>(NOISE).fill(0)
  for (const w of words(text)) noise[[...w].reduce((h, ch) => (h * 31 + ch.codePointAt(0)!) % NOISE, 7)] += 0.05
  return [...v, ...noise]
}

export function fakeAi() {
  const ai = {
    /** Every call's input texts, in order. */
    calls: [] as string[][],
    /** Set to make the next calls fail like an AI outage. */
    failWith: null as Error | null,
    /** When set, every call waits for it first: lets a test hold one embedding job while others finish. */
    gate: null as Promise<void> | null,
    async run(_model: string, input: { text: string[] }) {
      ai.calls.push(input.text)
      if (ai.gate) await ai.gate
      if (ai.failWith) throw ai.failWith
      return { shape: [input.text.length, CONCEPTS.length + NOISE], data: input.text.map(fakeEmbedding) }
    },
  }
  return ai
}
