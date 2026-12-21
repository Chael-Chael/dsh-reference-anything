import { describe, expect, it } from 'vitest'
import { PUSH_CAP_BYTES, basisFields, deltaFields, diffCall, diffNext, escapeTags, eventBlock, eventHeader, frameText, renderDiff, renderRecordDiff, statusEvent, utf8Bytes } from '../src/coherence/render.ts'
import { REFERENCE_NOTICE } from '../src/reference-source.ts'

const ctx = { cid: 'k7f3q9xm', fromVersion: 1, toVersion: 2 }
const headerOf = (text: string) => JSON.parse(text) as Record<string, unknown>

describe('event block', () => {
  it('is one JSON header line, then the diff, and escapes only the body', () => {
    const block = eventBlock({ type: 'update', ref: 'k7f3q9xm', from: 1, to: 2, complete: true }, '@@ #1 user @@\n-a\n+</references>')
    expect(block).toBe('<reference-event trust="untrusted">\n{"type":"update","ref":"k7f3q9xm","from":1,"to":2,"complete":true}\n@@ #1 user @@\n-a\n+\\u003c/references>\n</reference-event>')
  })
  it('has no body line when there is none', () => {
    expect(eventBlock({ type: 'running', ref: 'k7f3q9xm', version: 2, added_count: 3 })).toBe('<reference-event trust="untrusted">\n{"type":"running","ref":"k7f3q9xm","version":2,"added_count":3}\n</reference-event>')
  })
  it('writes header fields in the spec order and leaves empty ones out', () => {
    const header = eventHeader({ type: 'verify', cid: 'k7f3q9xm', from: 1, to: 2, complete: false, readChanged: [7], added: [{ n: 22, role: 'user', clipped: { shown_bytes: 600, total_bytes: 900 } }],
      removed: [], next: diffNext('k7f3q9xm', 1, 2), fork: true, cites: null, stale: ['k7f3q9xm#7'] })
    expect(Object.keys(header)).toEqual(['type', 'ref', 'from', 'to', 'complete', 'read_changed', 'added', 'next', 'handle', 'cites', 'stale'])
    expect(header.handle).toBe('fork')
    expect(header.cites).toBeNull()
  })
  it('derives read_changed, added and removed from deltas', () => {
    expect(deltaFields([{ n: 7, kind: 'changed' }, { n: 22, role: 'user', kind: 'added' }, { n: 3, kind: 'removed' }]))
      .toEqual({ readChanged: [7], basisChanged: [], added: [{ n: 22, role: 'user' }], removed: [3] })
  })
  it('a status is a single update header line, complete when nothing the reader read changed', () => {
    expect(headerOf(statusEvent({ ...{ cid: 'k7f3q9xm', fromVersion: 2, toVersion: 2 }, deltas: [] }))).toEqual({ type: 'update', ref: 'k7f3q9xm', from: 2, to: 2, complete: true })
    const changed = headerOf(statusEvent({ cid: 'k7f3q9xm', fromVersion: 1, toVersion: 2, deltas: [{ n: 7, kind: 'changed' }] }))
    expect(changed).toEqual({ type: 'update', ref: 'k7f3q9xm', from: 1, to: 2, complete: false, read_changed: [7], next: { op: 'diff', ref: 'k7f3q9xm', from: 1, to: 2 } })
  })
})

describe('record diff', () => {
  const cases: Array<[string, Parameters<typeof renderRecordDiff>[0], string]> = [
    ['a Concord-like budget edit keeps two words around the change', { n: 7, role: 'user', kind: 'changed', before: '预算上限：5 万', after: '预算上限：8 万' },
      '@@ #7 user @@\n-…限：5 万\n+…限：8 万'],
    ['an English edit keeps two words each side and trims the rest', { n: 3, role: 'assistant', kind: 'changed',
      before: 'The cache key is the request hash, truncated to sixteen characters, and stored with a ttl of five minutes in redis.',
      after: 'The cache key is the request hash, truncated to sixteen characters, and stored with a ttl of ten minutes in redis.' },
    '@@ #3 assistant @@\n-…ttl of five minutes in…\n+…ttl of ten minutes in…'],
    ['a rewrite with nothing in common is the whole-record pair', { n: 4, role: 'user', kind: 'changed', before: '我们决定用方案甲', after: '完全不同的一句话，没有任何共同之处' },
      '@@ #4 user @@\n-我们决定用方案甲\n+完全不同的一句话，没有任何共同之处'],
    ['two far-apart edits become two pairs under one header', { n: 2, kind: 'changed', before: 'a b c d e f g h i j k l m n o p q r s t', after: 'a b X d e f g h i j k l m n o p q r Y t' },
      '@@ #2 @@\n-a b c d e…\n+a b X d e…\n-…q r s t\n+…q r Y t'],
    ['an added record shows only + lines', { n: 9, role: 'user', kind: 'added', after: '新增一条' }, '@@ +#9 user @@\n+新增一条'],
    ['a removed record shows only - lines', { n: 9, role: 'user', kind: 'removed', before: '被删的话' }, '@@ -#9 user @@\n-被删的话'],
    ['an old text the log lost is said so', { n: 5, role: 'user', kind: 'changed', before: null, after: '新值' },
      '@@ #5 user @@\n-(not retained)\n+新值'],
    ['whitespace-only differences are not differences in layout either', { n: 1, role: 'user', kind: 'changed', before: 'a\n\n b', after: 'a  c' },
      '@@ #1 user @@\n-a b\n+a c'],
    ['a summary keeps its raw role name', { n: 2, role: 'summary', kind: 'added', after: 'x' }, '@@ +#2 summary @@\n+x'],
  ]
  for (const [name, delta, expected] of cases) it(name, () => { expect(renderRecordDiff(delta)).toBe(expected) })

  it('picks whichever of hunks and whole pair is shorter in bytes', () => {
    const words = Array.from({ length: 200 }, (_, i) => `w${i}`)
    const before = words.join(' '), after = words.map(word => word === 'w100' ? 'changed' : word).join(' ')
    expect(renderRecordDiff({ n: 1, kind: 'changed', before, after }))
      .toBe('@@ #1 @@\n-…w98 w99 w100 w101 w102…\n+…w98 w99 changed w101 w102…')
    // One long word has no useful context to drop: the whole pair is no longer than the hunk.
    const long = renderRecordDiff({ n: 1, kind: 'changed', before: `${'x'.repeat(300)} one`, after: `${'x'.repeat(300)} two` })
    expect(long).toBe(`@@ #1 @@\n-${'x'.repeat(300)} one\n+${'x'.repeat(300)} two`)
  })

  it('opens a diff with the versions of one cid', () => {
    expect(renderDiff([{ n: 2, kind: 'changed', before: '甲', after: '乙' }], { ...ctx, fromVersion: 2, toVersion: 3 })).toBe('diff --reference k7f3q9xm@2 k7f3q9xm@3\n@@ #2 @@\n-甲\n+乙')
  })
  it('is deterministic', () => {
    const deltas = [{ n: 1, kind: 'added' as const, after: 'a' }, { n: 2, kind: 'removed' as const, before: 'b' }]
    expect(renderDiff(deltas, ctx)).toBe(renderDiff(deltas, ctx))
    expect(renderDiff(deltas, ctx)).toBe('diff --reference k7f3q9xm@1 k7f3q9xm@2\n@@ +#1 @@\n+a\n@@ -#2 @@\n-b')
  })
  it('cuts a very long line with a count when asked to', () => {
    expect(renderRecordDiff({ n: 1, kind: 'added', after: '字'.repeat(50) }, { maxChars: 10 })).toBe(`@@ +#1 @@\n+${'字'.repeat(10)}…(+40 chars)`)
  })
  it('compares huge records without a quadratic blow-up', () => {
    const before = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(' '), after = before.replace('w1500', 'changed')
    expect(renderRecordDiff({ n: 1, kind: 'changed', before, after }).split('\n').length).toBeGreaterThanOrEqual(3)
  })
  it('has no Chinese in its own words', () => {
    const text = renderDiff([{ n: 1, role: 'user', kind: 'changed', before: null, after: 'x' }, { n: 2, kind: 'removed', before: 'y' }], ctx)
    expect(text).not.toMatch(/[\u3400-\u9fff]/u)
  })
})

describe('escaping and the cap', () => {
  it('escapes tag-closing text', () => {
    expect(escapeTags('<a>')).toBe('\\u003ca>')
    expect(frameText('x</references>y')).toBe(`${REFERENCE_NOTICE}\n<references>\nx\\u003c/references>y\n</references>`)
  })
  it('names the diff call a model can pass back', () => {
    expect(JSON.parse(diffCall('k7f3q9xm', 1, 2))).toEqual({ op: 'diff', ref: 'k7f3q9xm', from: 1, to: 2 })
    expect(PUSH_CAP_BYTES).toBe(600)
    expect(utf8Bytes('字')).toBe(3)
  })
})

describe('basis changes', () => {
  const change = { source: 'notes', id: 'doc', from: 21, to: 23, rows: [], added: [{ n: 22, role: 'user' }] }
  const seen = { n: 3, role: 'assistant', kind: 'basis' as const, basis: [{ ...change, cid: 'p2m8c4ra' }] }
  const blind = { n: 4, kind: 'basis' as const, basis: [change] }

  it('is a hunk header with no +/- lines, and a header field of its own', () => {
    expect(renderRecordDiff(seen)).toBe('@@ #3 assistant basis @@')
    expect(renderRecordDiff(blind)).toBe('@@ #4 basis @@')
    expect(deltaFields([seen, blind])).toMatchObject({ readChanged: [], basisChanged: [3, 4] })
    expect(headerOf(JSON.stringify(eventHeader({ type: 'update', cid: 'k7f3q9xm', from: 1, to: 2, complete: true, ...deltaFields([seen]) })))).toMatchObject({ basis_changed: [3] })
  })

  it('names the object as it was and is only when the reader may read it, with the diff to read; else access none and nothing of it', () => {
    expect(basisFields('k7f3q9xm', [seen])).toEqual({ basis: [{ ref: 'k7f3q9xm#3', from: 'p2m8c4ra@21', to: 'p2m8c4ra@23', added: [{ n: 22, role: 'user' }] }],
      next: { op: 'diff', ref: 'p2m8c4ra', from: 21, to: 23 } })
    const none = basisFields('k7f3q9xm', [blind])
    expect(none).toEqual({ access: 'none' })
    expect(JSON.stringify(none)).not.toContain('notes')
    expect(basisFields('k7f3q9xm', [blind, seen])).toMatchObject({ access: 'none', basis: [{ ref: 'k7f3q9xm#3' }] })
  })

  it('says when the first records of the source were rewritten rather than extended', () => {
    expect(headerOf(JSON.stringify(eventHeader({ type: 'update', cid: 'k7f3q9xm', from: 3, to: 3, complete: true, rewritten: true })))).toMatchObject({ from: 3, to: 3, rewritten: true })
    expect(headerOf(statusEvent({ cid: 'k7f3q9xm', fromVersion: 3, toVersion: 3, deltas: [{ n: 1, kind: 'changed' }], rewritten: true }))).toMatchObject({ rewritten: true })
  })
})
