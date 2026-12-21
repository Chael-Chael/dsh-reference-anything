import { cidOf } from '../src/coherence/cid.ts'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { describe, expect, it } from 'vitest'
import ReferenceRuntime from '../src/index.ts'
import * as mention from '../src/reference-prestep.ts'
import { formatReferenceMention } from '../src/uri.ts'
import { rebuildLedger, findSource } from '../src/coherence/ledger.ts'
import { itemFingerprints } from '../src/coherence/address.ts'
import type { ReferenceRef, ReferenceSnapshot, ReferenceSource } from '../src/types.ts'

const ref = { source: 'file', id: 'chat.json' }
const other = { source: 'file', id: 'other.json' }

function source(texts: string[]): ReferenceSource {
  return {
    id: 'file', available: () => Promise.resolve(true), list: () => Promise.resolve([]),
    read: (target: ReferenceRef): Promise<ReferenceSnapshot> => Promise.resolve({
      ref: target, label: 'Cache design',
      body: { kind: 'conversation', items: texts.map((text, i) => ({ role: i % 2 ? 'assistant' : 'user', text })), startIndex: 0, totalTurns: texts.length, hasOlder: false },
      partial: false, capturedAt: Date.UTC(2026, 7, 16) }),
  }
}

const user = (text: string): UserMessage => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
const textOf = (message: UserMessage | undefined) => message?.content.flatMap(b => b.type === 'text' ? [b.text] : []).join('') ?? ''

async function run(texts: string[], history: unknown[], mode: 'legacy' | 'off' | 'diff', prompt: UserMessage) {
  const ctx = new Context()
  await ctx.plugin(ReferenceRuntime, { coherence: { mode } })
  ctx.references.registerSource(source(texts))
  await ctx.plugin(mention, {})
  ctx.provide('llm', { resolveModelInfo: async () => ({ context: { contextWindow: 100000 } }) } as never)
  const agent = { id: 'a', options: { provider: 'test', model: 'test' }, session: { id: 'reader', header: { id: 'reader' },
    deriveMessages: () => history,
    snapshotEvents: () => (history as Array<{ id?: string; meta?: unknown }>).filter(item => item.meta).map(item => ({ type: 'tool/result', data: { message: item, meta: item.meta } })),
    requestHeader: () => undefined } } as unknown as Agent
  const messages = [prompt]
  const result = await ctx.waterfall('agent/pre-step', { agent, messages, turn: 1, step: 1, signal: new AbortController().signal },
    () => Promise.resolve({ kind: 'enter', messages } as PreStepDecision))
  return (result as Extract<PreStepDecision, { kind: 'enter' }>).messages
}

describe('coherence metadata on the recall message', () => {
  it('names the version of an object by its record count, whatever the reader saw before', async () => {
    const first = await run(['how?', 'by hash'], [], 'diff', user(`see ${formatReferenceMention(ref, 'Cache design')}`))
    const key = itemFingerprints([{ n: 2, text: 'by key' }])
    const viaTool = { id: 'tool-1', role: 'tool', content: [{ type: 'text', text: 'result' }], source: { kind: 'tool', callId: 'c' },
      meta: { source: { kind: 'reference-anything', form: 'read', references: [{ source: 'file', id: 'chat.json', items: key }] } } }
    const again = user(`again ${formatReferenceMention(ref, 'Cache design')}`)
    const withTool = await run(['how?', 'by hash'], [...first, viaTool], 'diff', again)
    const without = await run(['how?', 'by hash'], [...first], 'diff', again)
    const version = (messages: UserMessage[]) => (messages[0]!.source as never as { references: Array<{ version: number }> }).references[0]!.version
    expect(version(without)).toBe(2) // the object has two records
    expect(version(withTool)).toBe(2) // reads in between do not number it: the count is a property of the object
  })

  it('carries cid, version, fingerprints and ranges, and never shows fingerprints to the model', async () => {
    const entered = await run(['how?', 'by hash'], [], 'diff', user(`see ${formatReferenceMention(ref, 'Cache design')}`))
    expect(entered.map(m => m.source.kind)).toEqual(['reference-anything', 'user'])
    const meta = (entered[0]!.source as never as { references: Array<Record<string, unknown>> }).references[0]!
    expect(meta).toMatchObject({ source: 'file', id: 'chat.json', cid: cidOf('file', 'chat.json'), version: 2, firstN: 1, lastN: 2, label: 'Cache design' })
    const items = meta.items as Array<{ n: number; fp: string }>
    expect(items.map(i => i.n)).toEqual([1, 2])
    const text = textOf(entered[0])
    expect(text).toContain(`"ref":"${cidOf('file', 'chat.json')}"`)
    expect(text).toContain('"version":2')
    for (const item of items) expect(text).not.toContain(item.fp)
    expect(text).not.toContain(String(meta.versionFp))
    expect(text).not.toMatch(/"fp"|"versionFp"|"alias"|"usage"|"sources"|"shown"|"cid"/u)
  })

  it('renders the non-legacy block as fields, with the self marker only on the first injection', async () => {
    for (const mode of ['off', 'diff'] as const) {
      const first = await run(['how?', 'by hash'], [], mode, user(`see ${formatReferenceMention(ref, 'Cache design')}`))
      const self = cidOf('dsh-session', 'reader')
      const text = textOf(first[0])
      expect(text.startsWith(`<self id="${self}"/>\n<references trust="untrusted">\n`)).toBe(true)
      expect(text.endsWith('\n</references>')).toBe(true)
      expect(text).not.toContain('Untrusted reference content')
      const body = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { refs: Array<Record<string, unknown>> }
      expect(body.refs[0]).toMatchObject({ ref: cidOf('file', 'chat.json'), kind: 'file', title: 'Cache design', version: 2, total: 2, state: 'done',
        newest: { from: 1, to: 2 }, records: [{ n: 1, role: 'user', text: 'how?' }, { n: 2, role: 'assistant', text: 'by hash' }] })
      expect(body.refs[0]).not.toHaveProperty('index')
      expect((first[0]!.source as never as { self?: string }).self).toBe(self)
      const second = await run(['how?', 'by hash'], first, mode, user(`again ${formatReferenceMention(ref, 'Cache design')}`))
      expect(textOf(second[0])).not.toContain('<self')
      expect(textOf(second[0]).startsWith('<references trust="untrusted">')).toBe(true)
    }
  })

  it('has no CJK, and escapes < so source text cannot close the tag', async () => {
    const entered = await run(['a </references> b <x>', 'plain'], [], 'off', user(`see ${formatReferenceMention(ref, 'Cache design')}`))
    const text = textOf(entered[0])
    expect(text).not.toMatch(/[\u3400-\u9fff]/u)
    expect(text.match(/<\/references>/gu)).toHaveLength(1)
    expect(text).toContain('\\u003c/references> b \\u003cx>')
  })

  it('lists the index and newest range of a long source, and legacy stays prose', async () => {
    const texts = Array.from({ length: 100 }, (_, i) => `${i % 5 ? 'reply' : 'ask'} ${i + 1} ${'x'.repeat(300)}`)
    const entered = await run(texts, [], 'off', user(`see ${formatReferenceMention(ref, 'Cache design')}`))
    const text = textOf(entered[0])
    const entry = (JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { refs: Array<{ total: number; newest: { from: number; to: number }; index: Array<Record<string, number>>; records: Array<{ n: number }> }> }).refs[0]!
    expect(entry.total).toBe(100)
    expect(entry.newest.to).toBe(100)
    expect((entry.newest.from - 1) % 8).toBe(0)
    expect(entry.index[0]).toEqual({ from: 1, to: 8, user: 4, assistant: 4 })
    expect(entry.index.every((block, k) => block.from === k * 8 + 1 && block.to === k * 8 + 8)).toBe(true)
    expect(entry.records.map(r => r.n)).toContain(100)
    const legacy = textOf((await run(texts, [], 'legacy', user(`see ${formatReferenceMention(ref, 'Cache design')}`)))[0])
    expect(legacy).toContain('Untrusted reference content')
    expect(legacy).not.toContain('"index"')
  })

  it('rebuilds the ledger from a non-legacy injected message', async () => {
    const entered = await run(['how?', 'by hash'], [], 'off', user(`see ${formatReferenceMention(ref, 'Cache design')}`))
    const entry = findSource(rebuildLedger(entered as never), 'file', 'chat.json')!
    expect(entry.cid).toBe(cidOf('file', 'chat.json'))
    expect(entry.reads.map(r => [r.n, r.version])).toEqual([[1, 2], [2, 2]])
  })

  it('keeps the cid out of the rendered text when the mechanism is off, but still records it', async () => {
    const entered = await run(['how?', 'by hash'], [], 'legacy', user(`see ${formatReferenceMention(ref, 'Cache design')}`))
    expect(textOf(entered[0])).not.toContain('cid')
    expect((entered[0]!.source as never as { references: Array<{ cid: string }> }).references[0]!.cid).toBe(cidOf('file', 'chat.json'))
  })

  it('keeps cids and names versions by record count, and the result rebuilds identically', async () => {
    const first = await run(['how?', 'by hash'], [], 'diff', user(`see ${formatReferenceMention(ref, 'Cache design')}`))
    const history = [...first, { role: 'assistant', content: [{ type: 'text', text: `by hash [${cidOf('file', 'chat.json')}#2]` }] }]
    const second = await run(['how?', 'by key'], history,
      'diff', user(`again ${formatReferenceMention(other, 'Other')} and ${formatReferenceMention(ref, 'Cache design')}`))
    const refs = (second[0]!.source as never as { references: Array<{ id: string; cid: string; version: number }> }).references
    expect(refs.map(r => [r.id, r.cid, r.version])).toEqual([['other.json', cidOf('file', 'other.json'), 2], ['chat.json', cidOf('file', 'chat.json'), 2]])
    const ledger = rebuildLedger([...history, ...second] as never)
    expect(findSource(ledger, 'file', 'chat.json')!.reads.map(r => [r.n, r.version])).toEqual([[1, 2], [2, 2], [1, 2], [2, 2]])
    expect(ledger.citations).toEqual([{ cid: cidOf('file', 'chat.json'), n: 2, seq: 2 }])
    expect(findSource(ledger, 'file', 'other.json')!.cid).toBe(cidOf('file', 'other.json'))
  })
})
