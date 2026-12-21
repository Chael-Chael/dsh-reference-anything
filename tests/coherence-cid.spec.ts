import { describe, expect, it } from 'vitest'
import { assignCids, cidOf, formatRef, parseRef } from '../src/coherence/cid.ts'

describe('cidOf', () => {
  it('is deterministic, of the requested length and in the Crockford lowercase alphabet', () => {
    const a = cidOf('local', 'session-1')
    expect(a).toBe(cidOf('local', 'session-1'))
    expect(a).toMatch(/^[0-9a-hjkmnp-tv-z]{8}$/)
    expect(cidOf('local', 'session-1', 10)).toMatch(/^[0-9a-hjkmnp-tv-z]{10}$/)
    expect(cidOf('local', 'session-1', 10).startsWith(a)).toBe(true)
  })
  it('separates source from id', () => {
    expect(cidOf('ab', 'c')).not.toBe(cidOf('a', 'bc'))
    expect(cidOf('local', 'x')).not.toBe(cidOf('web', 'x'))
  })
})

describe('assignCids', () => {
  it('uses 8 characters unless two objects collide, then 10 for both', () => {
    const refs = [{ source: 's', id: '1' }, { source: 's', id: '2' }, { source: 's', id: '3' }]
    // ids 1 and 2 share their 8-character form; their 10-character forms differ.
    const forced = (_source: string, id: string, length = 8) => (id === '3' ? 'q3q3q3q3q3' : id === '1' ? 'cccccccc1a' : 'cccccccc2b').slice(0, length)
    const map = assignCids(refs, forced)
    expect(map.get('s:1')!.length).toBe(10)
    expect(map.get('s:2')!.length).toBe(10)
    expect(map.get('s:1')).not.toBe(map.get('s:2'))
    expect(map.get('s:3')!.length).toBe(8)
  })
  it('keeps 8 characters for distinct objects and tolerates duplicates', () => {
    const map = assignCids([{ source: 'a', id: '1' }, { source: 'a', id: '1' }, { source: 'a', id: '2' }])
    expect(map.size).toBe(2)
    expect([...map.values()].every(cid => cid.length === 8)).toBe(true)
  })
})

describe('parseRef / formatRef', () => {
  it('round-trips every form', () => {
    for (const text of ['k7f3q9xm', 'k7f3q9xm#5', 'k7f3q9xm#20-23', 'k7f3q9xm@2', 'k7f3q9xm#20-23@2', 'k7f3q9xmab#3@1']) {
      expect(formatRef(parseRef(text)!)).toBe(text)
    }
    expect(parseRef('k7f3q9xm#20-23@2')).toEqual({ cid: 'k7f3q9xm', from: 20, to: 23, version: 2 })
    expect(parseRef('k7f3q9xm#7')).toEqual({ cid: 'k7f3q9xm', from: 7, to: 7 })
  })
  it('rejects anything else', () => {
    for (const text of ['', 'k7f3q9x', 'K7F3Q9XM', 'k7f3q9xi', 'k7f3q9xm#', 'k7f3q9xm#0', 'k7f3q9xm#5-2', 'k7f3q9xm@0', 'k7f3q9xm#a', 'k7f3q9xm extra', 'k7f3q9xm#1-2-3'])
      expect(parseRef(text), text).toBeUndefined()
  })
})
