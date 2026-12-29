import { describe, expect, it } from 'vitest'
import { defineReferenceSource, fingerprint, readAllText, referenceBytes, type ReferenceDocItem } from '../src/reference-source.ts'

const signal = new AbortController().signal
const call = (budget: number) => ({ budget, signal, cwd: '' })
const source = (content: ReferenceDocItem[]) => defineReferenceSource({ source: 'big', load: async () => ({ title: 'Big', content }) })

/** The definition the fast version must keep matching: issued `next` tokens pin these values. */
function bigintFingerprint(value: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(value)) { hash ^= BigInt(byte); hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn }
  return hash.toString(16).padStart(16, '0')
}

// Astral, combining, CJK and unpaired surrogates: every width a record can hold.
const alphabet = ['a', '"', '\\', '\n', '<', 'é', '缓', '😀', '👩‍💻', '\ud83d', '\ude00', ' ']
let seed = 7
const random = (max: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % max }
const noise = (length: number) => Array.from({ length }, () => alphabet[random(alphabet.length)]).join('')

describe('fingerprint', () => {
  it('equals FNV-1a 64 for any text', () => {
    expect(fingerprint('')).toBe('cbf29ce484222325')
    expect(fingerprint('a')).toBe('af63dc4c8601ec8c')
    for (let i = 0; i < 300; i++) { const text = noise(random(200)); expect(fingerprint(text)).toBe(bigintFingerprint(text)) }
  })
})

describe('paging one oversized record', () => {
  it('reproduces every record exactly across widths, budgets and surrogates', async () => {
    for (let i = 0; i < 12; i++) {
      const content = [{ role: 'user' as const, text: noise(random(40)) }, { role: 'assistant' as const, text: noise(2_000 + random(3_000)) }, { role: 'user' as const, text: noise(random(40)) }]
      const pages = await readAllText(source(content), 'x', call(700 + random(2_500)))
      expect(pages.map(text => Array.from(text).length)).toEqual(content.map(item => Array.from(item.text).length))
      expect(pages).toEqual(content.map(item => item.text))
    }
  })

  it('fills the page: one more code point would not fit', async () => {
    const text = '缓😀a"'.repeat(5_000), budget = 2_048
    const page = await source([{ text }]).read('x', {}, call(budget))
    if (page.as !== 'text') throw new Error('expected text')
    expect(referenceBytes(page)).toBeLessThanOrEqual(budget)
    const taken = Array.from(page.content[0]!.text).length
    const longer = { ...page, content: [{ ...page.content[0]!, text: Array.from(text).slice(0, taken + 1).join('') }] }
    expect(referenceBytes(longer)).toBeGreaterThan(budget)
  })

  it('previews the beginning of an oversized newest record within budget', async () => {
    const text = '😀缓'.repeat(20_000)
    const preview = await source([{ text: 'older' }, { role: 'user', text }]).preview!('x', 1_500, call(1_500))
    expect(referenceBytes(preview)).toBeLessThanOrEqual(1_500)
    expect(preview.content).toHaveLength(1)
    expect(text.startsWith(preview.content[0]!.text)).toBe(true)
    expect(preview.content[0]!.text.length).toBeGreaterThan(100)
  })

  it('points a hit deep inside a long record at the match', async () => {
    const text = '😀缓a'.repeat(9_000) + 'needle' + '😀b'.repeat(9_000), plugin = source([{ text }])
    const { hits } = await plugin.search!('x', { query: 'needle' }, call(4_096))
    expect(hits[0]!.excerpt).toBe(Array.from(text).slice(27_000 - 72, 27_000 + 6 + 72).join(''))
    const page = await plugin.read('x', hits[0]!.args, call(4_096))
    if (page.as !== 'text') throw new Error('expected text')
    expect(page.content[0]!.text.startsWith('needle')).toBe(true)
    expect(page.content[0]!.offset).toBe(27_000)
  })

  it('does not scan a huge record once per page', async () => {
    // The old path built one array entry per character and re-joined it for every size it tried.
    const text = 'The quick brown 狐狸 jumps. '.repeat(400_000)
    const doc = { title: 'Big', revision: 'r', content: [{ text }] }
    const pinned = defineReferenceSource({ source: 'big', load: async () => doc })
    const started = performance.now()
    let next: string | undefined
    for (let i = 0; i < 5; i++) {
      const page = await pinned.read('x', next === undefined ? {} : { next }, call(16_384))
      if (page.as !== 'text') throw new Error('expected text')
      next = page.next!
    }
    // Generous for a loaded machine; the old path took several seconds.
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
