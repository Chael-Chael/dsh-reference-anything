import { describe, expect, it } from 'vitest'
import { resolveCoherence } from '../src/coherence/config.ts'
import { itemFingerprints } from '../src/coherence/address.ts'
import { assignCids, cidOf } from '../src/coherence/cid.ts'
import { cidsFor, findSource, latestReads, parseCitations, rebuildLedger, type LedgerMessage } from '../src/coherence/ledger.ts'

function recall(refs: Array<{ id: string; texts: Array<[number, string]>; source?: string }>, form = 'recall'): LedgerMessage {
  return { role: 'user', content: [{ type: 'text', text: 'ctx' }], source: { kind: 'reference-anything', form, version: 1,
    references: refs.map(ref => ({ source: ref.source ?? 'file', id: ref.id, label: ref.id,
      items: itemFingerprints(ref.texts.map(([n, text]) => ({ n, text }))).map(item => ({ n: item.n, fp: item.fp })) })) } }
}
const assistant = (text: string): LedgerMessage => ({ role: 'assistant', content: [{ type: 'text', text }] })

describe('config', () => {
  it('defaults to legacy with the documented fields', () => {
    expect(resolveCoherence(undefined)).toEqual({ mode: 'legacy', relevance: 'declared', readRule: true, provenance: false, pinnedReads: false, fork: 'off', access: 'mention', world: {} })
    expect(resolveCoherence({ mode: 'diff' }).mode).toBe('diff')
  })
})

describe('cids', () => {
  it('gives every entry its global id, in first-reference order, kept across later reads', () => {
    const ledger = rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }, { id: 'y', texts: [[1, 'b']] }]), recall([{ id: 'x', texts: [[2, 'c']] }])])
    expect(ledger.sources.map(s => [s.id, s.cid])).toEqual([['x', cidOf('file', 'x')], ['y', cidOf('file', 'y')]])
    expect(cidsFor(ledger, [{ source: 'file', id: 'y' }, { source: 'file', id: 'z' }, { source: 'file', id: 'z' }])).toEqual([cidOf('file', 'y'), cidOf('file', 'z'), cidOf('file', 'z')])
    expect(ledger.sources.every(entry => /^[0-9a-hjkmnp-tv-z]{8}$/u.test(entry.cid))).toBe(true)
  })

  it('uses 10 characters for both of a colliding pair', () => {
    // Force a collision through a hash that maps two objects to one short cid.
    const hash = (source: string, id: string, length?: number) => id === 'a' || id === 'b' ? 'abcdefgh'.padEnd(length ?? 8, 'j') : cidOf(source, id, length)
    const all = assignCids([{ source: 'file', id: 'a' }, { source: 'file', id: 'b' }, { source: 'file', id: 'c' }], hash)
    expect(all.get('file:a')).toBe('abcdefghjj')
    expect(all.get('file:b')).toBe('abcdefghjj')
    expect(all.get('file:c')).toHaveLength(8)
  })

  it('ignores entries an older log wrote about a source reached through another (`via`)', () => {
    const carrier = cidOf('file', 'x')
    const old = { role: 'user', source: { kind: 'reference-anything', form: 'coherence', references: [{ source: 'file', id: 'n', via: carrier, items: [{ n: 1, fp: 'f' }] }, { source: 'file', id: 'o', via: 'A', items: [{ n: 1, fp: 'f' }] }],
      notices: [{ carrier, source: 'file', id: 'n', versionFp: 'v' }] } } as LedgerMessage
    const ledger = rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }]), old])
    expect(ledger.sources.map(entry => entry.id)).toEqual(['x'])
    expect(ledger.pushes).toHaveLength(1)
  })
})

describe('the lockfile: the version of an object is its record count', () => {
  const pinned = (id: string, n: number, texts: Array<[number, string]>, pin?: { n: number; fp?: string }, form = 'recall'): LedgerMessage => ({ role: 'user', content: [{ type: 'text', text: 'ctx' }],
    source: { kind: 'reference-anything', form, version: 1, references: [{ source: 'file', id, ...(pin ? { pin } : {}), total: n,
      items: itemFingerprints(texts.map(([k, text]) => ({ n: k, text }))).map(item => ({ n: item.n, fp: item.fp })) }] } })

  it('stamps each read with the object\'s record count at that time, and keeps the newest pin', () => {
    const ledger = rebuildLedger([
      pinned('x', 21, [[1, 'a'], [2, 'b']], { n: 21, fp: 'p21' }),
      pinned('x', 23, [[22, 'c']], { n: 23, fp: 'p23' }),
    ])
    const entry = findSource(ledger, 'file', 'x')!
    expect(entry.reads.map(read => [read.n, read.version])).toEqual([[1, 21], [2, 21], [22, 23]])
    expect(entry.pin).toEqual({ n: 23, fp: 'p23' })
    expect('versions' in entry).toBe(false)
  })

  it('falls back to the size a preview reported, then to the highest record shown', () => {
    const ledger = rebuildLedger([pinned('x', 9, [[1, 'a']]), recall([{ id: 'y', texts: [[4, 'q']] }])])
    expect(findSource(ledger, 'file', 'x')!.reads[0]!.version).toBe(9)
    expect(findSource(ledger, 'file', 'y')!.reads[0]!.version).toBe(4)
  })

  it('does not let a read of an older state move the pin back', () => {
    const old = { ...pinned('x', 21, [[2, 'b']], { n: 21, fp: 'p21' }), meta: undefined } as LedgerMessage
    const source = { ...(old.source as Record<string, unknown>) }
    ;(source.references as Array<Record<string, unknown>>)[0]!.pinned = true
    const ledger = rebuildLedger([pinned('x', 23, [[1, 'a']], { n: 23, fp: 'p23' }), { ...old, source }])
    expect(findSource(ledger, 'file', 'x')!.pin).toEqual({ n: 23, fp: 'p23' })
  })

  it('takes a whole-source observation as a pin of its own, and records without a version table', () => {
    const ledger = rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }]), { role: 'tool', content: [{ type: 'text', text: 'r' }],
      meta: { source: { kind: 'reference-anything', form: 'status', references: [{ source: 'file', id: 'x', items: [], full: { versionFp: 'F3', items: [1, 2, 3].map(n => ({ n, fp: `f${n}` })) } }] } } }])
    const entry = findSource(ledger, 'file', 'x')!
    expect(entry.pin).toEqual({ n: 3, fp: 'F3' })
    expect(entry.reads).toHaveLength(1) // a status that read nothing adds no read
  })

  it('remembers what a push told the reader about the objects behind a source, keeping the newest per object', () => {
    const told = (n: number) => ({ role: 'user', content: [{ type: 'text', text: 'push' }], source: { kind: 'reference-anything', form: 'coherence', references: [{ source: 'file', id: 'x', items: [],
      basis: [{ source: 'file', id: 'a', n, fp: `p${n}`, rows: [{ n: 3, fp: 'r' }] }] }] } }) as LedgerMessage
    const entry = findSource(rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }]), told(23), told(21)]), 'file', 'x')!
    expect(entry.told).toEqual([{ source: 'file', id: 'a', n: 23, fp: 'p23', rows: [{ n: 3, fp: 'r' }] }])
  })

  it('ignores a malformed pin or basis entry', () => {
    expect(() => rebuildLedger([{ role: 'user', source: { kind: 'reference-anything', form: 'recall', references: [{ source: 's', id: 'i', pin: { n: 'x' }, basis: [null, { source: 1 }], items: [] }] } }])).not.toThrow()
  })
})

describe('citations', () => {
  it('parses the fixed format, several in a row, ignoring code fences and other shapes', () => {
    expect(parseCitations('see [k7f3q9xm#7][p2m8c4ra5t#2] and [k7f3q9xm#10].')).toEqual([{ cid: 'k7f3q9xm', n: 7 }, { cid: 'p2m8c4ra5t', n: 2 }, { cid: 'k7f3q9xm', n: 10 }])
    expect(parseCitations('x\n```\n[k7f3q9xm#1]\n```\ny [k7f3q9xm#2] ~~~\n[k7f3q9xm#3]\n~~~')).toEqual([{ cid: 'k7f3q9xm', n: 2 }])
    expect(parseCitations('[A#1] [K7F3Q9XM#1] [k7f3q9xm# 1] [k7f3q9xm#0] [k7f3q9xm#x] (k7f3q9xm#1) [k7f3q9x#1] [k7f3q9xmu#1] [k7f3q9xmu1#1]')).toEqual([])
    expect(parseCitations('open\n```\n[k7f3q9xm#9]')).toEqual([])
  })

  it('expands a range into one citation per record', () => {
    expect(parseCitations('[k7f3q9xm#3-5] [k7f3q9xm#6-4]')).toEqual([3, 4, 5].map(n => ({ cid: 'k7f3q9xm', n })))
  })

  it('collects only assistant citations with their message position', () => {
    const cid = cidOf('file', 'x')
    const ledger = rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }]), { role: 'user', content: [{ type: 'text', text: `[${cid}#1]` }] }, assistant(`per [${cid}#1][${cid}#3]`)])
    expect(ledger.citations).toEqual([{ cid, n: 1, seq: 2 }, { cid, n: 3, seq: 2 }])
  })
})

describe('pushes', () => {
  it('recognizes delivered coherence pushes', () => {
    const push: LedgerMessage = { role: 'user', source: { kind: 'reference-anything', form: 'coherence', version: 1, references: [{ cid: 'k7f3q9xm', fromVersion: 1, toVersion: 2, ns: [7] }] } }
    const ledger = rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }]), push])
    expect(ledger.pushes).toHaveLength(1)
    expect(ledger.pushes[0]).toMatchObject({ seq: 1, meta: { form: 'coherence' } })
    expect(ledger.sources).toHaveLength(1)
  })

  it('skips malformed metadata without throwing', () => {
    expect(() => rebuildLedger([{ role: 'user', source: { kind: 'reference-anything', form: 'recall', references: [null, { source: 1 }, { source: 's', id: 'i', items: [{ n: 'x' }] }] } }])).not.toThrow()
  })
})

describe('tool results and full observations', () => {
  const fp = (texts: Array<[number, string]>) => itemFingerprints(texts.map(([n, text]) => ({ n, text }))).map(item => ({ n: item.n, fp: item.fp }))
  const full = (texts: Array<[number, string]>) => ({ versionFp: `F:${texts.map(([n, t]) => n + t).join('|')}`, items: fp(texts) })
  /** A tool message whose meta carries the record, as the reference tool writes it. */
  const tool = (form: string, ref: Record<string, unknown>): LedgerMessage => ({ role: 'tool', content: [{ type: 'text', text: 'result' }], meta: { retainedMessages: 1, source: { kind: 'reference-anything', form, version: 1, references: [{ source: 'file', id: 'x', ...ref }] } } })

  it('rebuilds reads and searches from the tool-result meta, not from the message source', () => {
    const ledger = rebuildLedger([
      recall([{ id: 'x', texts: [[1, 'a']] }]),
      tool('read', { items: fp([[2, 'b']]) }),
      tool('search', { items: [{ n: 3, fp: 'f3', start: 4, end: 20 }] }),
    ])
    const entry = findSource(ledger, 'file', 'x')!
    expect(entry.reads.map(read => [read.n, read.via, read.range?.start])).toEqual([[1, 'preview', undefined], [2, 'read', undefined], [3, 'search', 4]])
    expect(ledger.sources).toHaveLength(1)
  })

  it('gives an object first met through a tool result its own cid', () => {
    const ledger = rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }]), { ...tool('read', { id: 'y', items: fp([[1, 'q']]) }) }])
    expect(ledger.sources.map(entry => [entry.id, entry.cid])).toEqual([['x', cidOf('file', 'x')], ['y', cidOf('file', 'y')]])
  })

  it('leaves a status that read nothing out of the reads', () => {
    const ledger = rebuildLedger([recall([{ id: 'x', texts: [[1, 'a']] }]), tool('status', { items: [], full: full([[1, 'a']]) })])
    expect(findSource(ledger, 'file', 'x')!.reads).toHaveLength(1)
  })

  it('ignores malformed full observations', () => {
    expect(() => rebuildLedger([tool('status', { items: [], full: { versionFp: 1 } }), tool('status', { items: [], full: { versionFp: 'f', items: [null, { n: 'x' }] } })])).not.toThrow()
  })
})
