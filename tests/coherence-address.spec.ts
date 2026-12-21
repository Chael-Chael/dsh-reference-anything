import { describe, expect, it } from 'vitest'
import { compare, itemFingerprints, normalize, pinOf, prefixFp, versionOf } from '../src/coherence/address.ts'

describe('normalize', () => {
  it('collapses whitespace runs and trims', () => {
    expect(normalize('  a \n\t b   c  ')).toBe('a b c')
  })
})

describe('itemFingerprints', () => {
  it('is stable under whitespace changes and changes with content', () => {
    const a = itemFingerprints([{ n: 1, text: 'budget:  5万\n' }, { n: 2, text: 'ok' }])
    const b = itemFingerprints([{ n: 1, text: ' budget: 5万' }, { n: 2, text: 'ok' }])
    const c = itemFingerprints([{ n: 1, text: 'budget: 8万' }, { n: 2, text: 'ok' }])
    expect(a).toEqual(b)
    expect(a[0]!.fp).not.toBe(c[0]!.fp)
    expect(a[1]).toEqual(c[1])
    expect(a[0]!.fp).toMatch(/^[0-9a-f]{16}$/)
  })

  it('versionOf depends on numbers and fingerprints, deterministically', () => {
    const a = itemFingerprints([{ n: 1, text: 'x' }, { n: 2, text: 'y' }])
    expect(versionOf(a)).toBe(versionOf(itemFingerprints([{ n: 1, text: 'x' }, { n: 2, text: 'y' }])))
    expect(versionOf(a)).not.toBe(versionOf(itemFingerprints([{ n: 1, text: 'x' }, { n: 3, text: 'y' }])))
  })
})

describe('compare', () => {
  it('aligns by record number and reports changed, added and removed', () => {
    const before = itemFingerprints([{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }])
    const after = itemFingerprints([{ n: 1, text: 'a' }, { n: 2, text: 'B' }, { n: 4, text: 'd' }])
    expect(compare(before, after)).toEqual([
      { n: 2, kind: 'changed' }, { n: 3, kind: 'removed' }, { n: 4, kind: 'added' },
    ])
  })

  it('reports nothing for equal sequences', () => {
    const same = itemFingerprints([{ n: 1, text: 'a' }])
    expect(compare(same, same)).toEqual([])
  })
})

describe('the version of an object is its record count and a prefix hash', () => {
  const records = (...texts: string[]) => texts.map(text => ({ text }))

  it('counts the records and hashes them in order', () => {
    const pin = pinOf(records('a', 'b', 'c'))
    expect(pin.n).toBe(3)
    expect(pin.fp).toBe(versionOf(itemFingerprints([{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }])))
  })

  it('keeps the prefix hash while the object only grows, and loses it when an early record is rewritten', () => {
    const before = pinOf(records('a', 'b', 'c'))
    const grown = itemFingerprints([{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }, { n: 4, text: 'd' }, { n: 5, text: 'e' }])
    expect(prefixFp(grown, before.n)).toBe(before.fp)
    const rewritten = itemFingerprints([{ n: 1, text: 'a' }, { n: 2, text: 'B' }, { n: 3, text: 'c' }, { n: 4, text: 'd' }])
    expect(prefixFp(rewritten, before.n)).not.toBe(before.fp)
  })

  it('ignores whitespace-only edits, like every fingerprint here', () => {
    expect(pinOf(records('a  b', 'c')).fp).toBe(pinOf(records('a b', ' c ')).fp)
  })
})
