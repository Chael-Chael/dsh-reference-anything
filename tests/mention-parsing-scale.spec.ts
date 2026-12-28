import { describe, expect, it } from 'vitest'
import { encodeReferenceUri, parseReferenceText } from '../src/uri.ts'

const uri = encodeReferenceUri({ source: 'web', id: 'claude:abc' })

describe('mention parsing on long pasted text', () => {
  // The old expression needed over a minute for these; the limit only has to tell linear from quadratic.
  it.each([
    ['openers that never close', '@['.repeat(256 * 1024)],
    ['prose with stray openers', '@[ a value that is never closed '.repeat(16 * 1024)],
    ['element tags that never close', '<local-agent-reference>'.repeat(24 * 1024)],
  ])('stays linear with %s', (_name, noise) => {
    const started = performance.now()
    const parsed = parseReferenceText(`@[plan](${uri}) ${noise}`)
    expect(performance.now() - started).toBeLessThan(2_000)
    expect(parsed.references).toEqual([{ ref: { source: 'web', id: 'claude:abc' }, label: 'plan' }])
    expect(parsed.text).toBe(`@plan ${noise}`)
  }, 5_000)

  it('still finds references after and inside text that only looks like a mention', () => {
    expect(parseReferenceText(`@[broken ${uri} \\\n @[real \\] one](${uri}) @[x](https://a.b) ${uri}`)).toEqual({
      text: '@[broken @claude:abc \\\n @real ] one @[x](https://a.b) @claude:abc',
      references: ['claude:abc', 'real ] one', 'claude:abc'].map(label => ({ ref: { source: 'web', id: 'claude:abc' }, label })),
    })
  })

  it('keeps an outer opener as the start of the label, as before', () => {
    expect(parseReferenceText(`@[a @[b](${uri})`).references).toEqual([{ ref: { source: 'web', id: 'claude:abc' }, label: 'a @[b' }])
  })
})
