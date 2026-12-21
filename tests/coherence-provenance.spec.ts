import { cidOf } from '../src/coherence/cid.ts'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { pinOf, textFingerprint } from '../src/coherence/address.ts'
import { rebuildLedger, type LedgerMessage } from '../src/coherence/ledger.ts'
import { NO_ACCESS_NOTICE, provenanceOf, relayView, speakerOf, tagRecords } from '../src/coherence/provenance.ts'
import { ledgerMessages } from '../src/coherence/state.ts'
import * as dshSession from '../src/sources/dsh-session/index.ts'
import { sessionDoc } from '../src/sources/dsh-session/index.ts'
import { defineReferenceSource, referenceError } from '../src/reference-source.ts'
import { harness, model, person, textOf, READER, type CustomSource } from './coherence-harness.ts'
import type { CoherenceConfig } from '../src/coherence/config.ts'

const NOTES = cidOf('notes', 'doc')

const A_OLD = '预算上限：5 万'
const A_NEW = '预算上限：8 万'
const base = () => [person('预算上限是多少'), model(A_OLD), person('好的')]

describe('tags', () => {
  it('speaker comes from role and the source\'s own human flag, never text', () => {
    expect(speakerOf({ role: 'user', human: true })).toBe('user')
    expect(speakerOf({ role: 'user', human: false })).toBe('tool')
    expect(speakerOf({ role: 'assistant' })).toBe('assistant')
    expect(speakerOf({ role: 'summary' })).toBeUndefined()
    expect(speakerOf({ role: 'assistant' }, true)).toBe('tool')
    expect(tagRecords({ source: 'notes', id: 'doc' }, [{ n: 2, role: 'assistant' }], 3)).toEqual([{ cid: cidOf('notes', 'doc'), source: 'notes', id: 'doc', n: 2, version: 3, speaker: 'assistant', trust: 'untrusted' }])
  })

  it('a preview carries provenance in metadata only, and only with the mechanism on', async () => {
    for (const provenance of [true, false]) {
      const h = await harness({ mode: 'diff', provenance }, base())
      const [recall] = (await h.step([h.mention('预算多少？')])).filter(message => (message.source as { form?: string }).form === 'recall')
      const reference = (recall!.source as { references: Array<Record<string, unknown>> }).references[0]!
      if (provenance) {
        expect(reference.provenance).toEqual([1, 2, 3].map(n => ({ cid: NOTES, source: 'notes', id: 'doc', n, version: 3, speaker: n === 2 ? 'assistant' : 'user', trust: 'untrusted' })))
        expect(textOf(recall)).not.toMatch(/speaker|"trust"/u)
      } else expect(reference).not.toHaveProperty('provenance')
    }
  })
})

describe('derivation from a log', () => {
  const read = (items: Array<{ n: number; fp: string }>): LedgerMessage => ({ role: 'user', source: { kind: 'reference-anything', form: 'recall', references: [{ source: 'notes', id: 'doc', items }] } })
  const typed: LedgerMessage = { role: 'user', source: { kind: 'user' } }
  const said = (text: string): LedgerMessage => ({ role: 'assistant', content: [{ type: 'text', text }] })

  it('an answer draws on its citations, else on everything read in its turn', () => {
    const log = [typed, read([{ n: 1, fp: 'a' }, { n: 2, fp: 'b' }]), said(`用到 [${NOTES}#2]`), said('没有标注'), typed, said('新一轮，什么都没读')]
    const derived = provenanceOf(log)
    expect(derived[1]!.embeds.map(row => [row.n, row.fp])).toEqual([[1, 'a'], [2, 'b']])
    expect(derived[2]!.derives).toEqual([{ source: 'notes', id: 'doc', n: 2, fp: 'b' }])
    expect(derived[3]!.derives.map(row => row.n)).toEqual([1, 2])
    expect(derived[5]!.derives).toEqual([])
  })

  it('a cited record the reader never read draws on nothing', () => {
    const derived = provenanceOf([typed, read([{ n: 1, fp: 'a' }]), said(`[${NOTES}#9]`)])
    expect(derived[2]!.derives).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The DSH session source.

const textBlock = (text: string) => [{ type: 'text', text }]
const userEvent = (text: string, source: unknown) => ({ type: 'user/message', data: { role: 'user', id: `u-${text.length}`, content: textBlock(text), source } })
const assistantEvent = (text: string) => ({ type: 'assistant/message', data: { message: { role: 'assistant', content: textBlock(text) } } })
const toolEvent = (text: string, meta?: unknown) => ({ type: 'tool/result', data: { message: { role: 'tool', content: textBlock(text) }, ...(meta ? { meta } : {}) } })
const recall = (items: Array<{ n: number; fp: string }>, pin: { n: number; fp?: string } = pinOf(base())) => ({ kind: 'reference-anything', form: 'recall', version: pin.n, references: [{ source: 'notes', id: 'doc', pin, items }] })
const B_ID = 'session-B'
const CARRIER = cidOf('dsh-session', B_ID)
const emit = (ctx: Context, name: string, ...args: unknown[]) => (ctx as unknown as { emit(name: string, ...args: unknown[]): void }).emit(name, ...args)

/** Session B asked about A, was shown A's record 2, and answered from it. */
const sessionB = () => [
  { type: 'system/message', data: { role: 'system', content: textBlock('system text') } },
  userEvent('预算多少', { kind: 'user' }),
  userEvent('<runtime>环境</runtime>', { kind: 'runtime-context', form: 'snapshot' }),
  userEvent(A_OLD, recall([{ n: 1, fp: textFingerprint('预算上限是多少') }, { n: 2, fp: textFingerprint(A_OLD) }, { n: 3, fp: textFingerprint('好的') }])),
  toolEvent('ls output'),
  assistantEvent(`预算上限是 5 万 [${NOTES}#2]`),
]

describe('the DSH session source', () => {
  it('turns a session surface into records: persons, injected blocks with what they embed, assistant text, tool results aside', () => {
    const { main, tools } = sessionDoc(B_ID, sessionB() as never)
    expect(main.map(item => [item.role, item.human])).toEqual([['user', true], ['user', false], ['assistant', undefined]])
    expect(main[1]!.provenance?.embeds?.map(row => row.n)).toEqual([1, 2, 3])
    expect(main[2]!.provenance?.derives).toEqual([{ source: 'notes', id: 'doc', n: 2, fp: textFingerprint(A_OLD), pin: pinOf(base()) }])
    expect(main[0]!.provenance).toBeUndefined()
    expect(tools.map(item => item.text)).toEqual(['ls output'])
  })

  it('compaction checkpoints become summaries', () => {
    const { main } = sessionDoc(B_ID, [userEvent('摘要', { kind: 'compact-checkpoint' }), userEvent('问', { kind: 'user' })] as never)
    expect(main.map(item => item.role)).toEqual(['summary', 'user'])
  })

  it('hides a record that embeds a source the reader may not read, from structure only', async () => {
    const items = [{ text: 'A 的原文', provenance: { embeds: [{ source: 'notes', id: 'doc', n: 2, fp: 'x' }] } }, { text: '它自己的话' }]
    expect((await relayView(items, async () => false)).map(item => item.text)).toEqual([NO_ACCESS_NOTICE, '它自己的话'])
    expect((await relayView(items, async () => true)).map(item => item.text)).toEqual(['A 的原文', '它自己的话'])
    expect((await relayView(items, undefined)).map(item => item.text)).toEqual([NO_ACCESS_NOTICE, '它自己的话'])
  })
})

/**
 * The world of the chain tests: A is the editable `notes` source, the sessions are DSH sessions (B read A, and more may be added),
 * and the reader C (the harness's reader) reads the one named `ref`.
 */
async function chain(coherence: CoherenceConfig, options: { sessions?: Record<string, unknown[]>; ref?: string; a?: ReturnType<typeof base> } = {}) {
  let a = options.a ?? [person('预算上限是多少'), model(A_OLD), person('好的')]
  const surfaces: Record<string, unknown[]> = { [B_ID]: sessionB(), ...options.sessions }
  const state = { off: false, a: () => a, setA: (next: typeof a) => { a = next }, setSurface: (next: unknown[], id = B_ID) => { surfaces[id] = next }, setOff: (value: boolean) => { state.off = value } }
  const source: CustomSource = {
    ref: { source: 'dsh-session', id: options.ref ?? B_ID },
    async register(ctx: Context) {
      ctx.references.registerPlugin(defineReferenceSource({
        source: 'notes',
        async check() { if (state.off) throw referenceError('SOURCE_DISABLED', 'notes is switched off.') },
        async load() {
          if (state.off) throw referenceError('SOURCE_DISABLED', 'notes is switched off.')
          return { title: '预算讨论', content: state.a() }
        },
        async probe() { return JSON.stringify(state.a()) },
      }))
      ctx.provide('sessionQuery', {
        listSessions: async () => [], readTitleSnapshots: async () => [],
        readSurface: async (id: string) => ({ events: surfaces[id] ?? [] }),
      } as never)
      await ctx.plugin(dshSession)
    },
  }
  const h = await harness(coherence, [], { source })
  return { h, ...state }
}

const A_CHANGED = () => [...base(), person(A_NEW), model('已记录')]
const A_ASSISTANT_ONLY = () => [...base(), model('已记录')]
const B_THREE = sessionDoc(B_ID, sessionB() as never).main[2]!

/** C has read B (which rests on A) and cited B's record 3. */
async function reader(coherence: CoherenceConfig, grantA: boolean) {
  const world = await chain(coherence)
  if (grantA) world.h.ctx.references.grantPlugin(READER, 'notes', 'doc')
  await world.h.step([world.h.mention('B 怎么说？')])
  world.h.say(`B 认为预算上限是 5 万 [${CARRIER}#3]`)
  return world
}
const secrets = [A_OLD, A_NEW, '预算讨论', NOTES]

describe('basis changes: A to B to C', () => {
  it('the ledger holds a record that rests on others by its own plain fingerprint and pins the object by its count', async () => {
    const { h } = await reader({ mode: 'diff', provenance: true }, false)
    const entry = rebuildLedger(ledgerMessages(h.agent.session as never)).sources[0]!
    expect(entry.cid).toBe(CARRIER)
    expect(entry.reads.find(row => row.n === 3)!.fingerprint).toBe(textFingerprint(B_THREE.text))
    expect(entry.pin?.n).toBe(3)
  })

  it('reports nothing while A is unchanged, right after the read and later', async () => {
    const { h } = await reader({ mode: 'diff', provenance: true }, true)
    expect(await h.step([])).toEqual([])
    expect(await h.step([])).toEqual([])
    expect(await h.stop()).toEqual([])
  })

  it('tells a reader that may read A which record of B rests on a changed record of A, and where to read it, once', async () => {
    const { h, setA } = await reader({ mode: 'diff', provenance: true }, true)
    setA(A_CHANGED())
    const out = await h.step([])
    expect(out).toHaveLength(1)
    const text = textOf(out[0])
    const header = JSON.parse(text.split('\n')[1]!) as Record<string, unknown>
    expect(header).toMatchObject({ type: 'update', ref: CARRIER, basis_changed: [2, 3], basis: expect.arrayContaining([{ ref: `${CARRIER}#2`, from: `${NOTES}@3`, to: `${NOTES}@5`, added: [{ n: 4, role: 'user' }] }, { ref: `${CARRIER}#3`, from: `${NOTES}@3`, to: `${NOTES}@5`, added: [{ n: 4, role: 'user' }] }]), next: { op: 'diff', ref: NOTES, from: 3, to: 5 } })
    expect(header).not.toHaveProperty('read_changed')
    expect(header).not.toHaveProperty('access')
    expect(text).toContain('@@ #3 assistant basis @@')
    expect(text).toContain(A_NEW)
    // The push is in the log with the new effective fingerprint: the same change is not pushed twice.
    const ledger = rebuildLedger(ledgerMessages(h.agent.session as never))
    expect(ledger.sources.map(entry => entry.cid)).toEqual([CARRIER])
    expect(await h.step([])).toEqual([])
    expect(await h.stop()).toEqual([])
    // A changes again: told again.
    setA([...A_CHANGED(), person('预算上限：9 万')])
    expect(textOf((await h.step([]))[0])).toContain('"basis_changed":[2,3]')
  })

  for (const [name, coherence, code] of [
    ['mention mode (UNAUTHORIZED)', { mode: 'diff', provenance: true } as CoherenceConfig, 'UNAUTHORIZED'],
    ['world mode (OUT_OF_WORLD)', { mode: 'diff', provenance: true, access: 'world' } as CoherenceConfig, 'OUT_OF_WORLD'],
  ] as const) {
    it(`tells a reader that may not read A only that the basis changed, in ${name}: access none, nothing of A`, async () => {
      const { h, setA } = await reader(coherence, false)
      // The reader really is refused with this code.
      await expect(h.ctx.references.assertPluginGranted(h.agent.session as never, { ...h.ctx.references.plugin('notes')!, ungated: undefined }, 'doc', { budget: 1000, signal: new AbortController().signal, cwd: process.cwd() }))
        .rejects.toMatchObject({ code })
      setA(A_CHANGED())
      const out = await h.step([])
      expect(out).toHaveLength(1)
      const text = textOf(out[0])
      const header = JSON.parse(text.split('\n')[1]!) as Record<string, unknown>
      expect(header).toMatchObject({ ref: CARRIER, basis_changed: [2, 3], access: 'none' })
      expect(header).not.toHaveProperty('basis')
      expect(header).not.toHaveProperty('next')
      for (const secret of [...secrets, 'notes', 'doc']) expect(text).not.toContain(secret)
      expect(JSON.stringify(out[0]!.source)).not.toContain(NOTES)
      expect(await h.step([])).toEqual([])
    })
  }

  it('says nothing when A\'s source is switched off, even though A changed', async () => {
    const { h, setA, setOff } = await reader({ mode: 'diff', provenance: true }, true)
    setOff(true)
    setA(A_CHANGED())
    expect(await h.step([])).toEqual([])
    expect(await h.stop()).toEqual([])
  })

  it('also stops a turn about it (verify), with the same data', async () => {
    const { h, setA } = await reader({ mode: 'verify', provenance: true }, false)
    setA(A_CHANGED())
    const [steer] = await h.stop()
    expect(textOf(steer)).toContain('"type":"verify"')
    expect(textOf(steer)).toContain('"basis_changed":[3]')
    expect(textOf(steer)).toContain('"access":"none"')
    for (const secret of secrets) expect(textOf(steer)).not.toContain(secret)
  })

  it('has no basis behaviour with provenance off: plain fingerprints, nothing pushed', async () => {
    const { h, setA } = await reader({ mode: 'diff', provenance: false }, true)
    const entry = rebuildLedger(ledgerMessages(h.agent.session as never)).sources[0]!
    expect(entry.reads.every(read => /^[0-9a-f]{16}$/u.test(read.fingerprint))).toBe(true)
    setA(A_CHANGED())
    expect(await h.step([])).toEqual([])
    expect(await h.stop()).toEqual([])
  })

  it('follows the chain D, C, B, A to D, and stops at a cycle', async () => {
    const recallB = { kind: 'reference-anything', form: 'recall', version: 3, references: [{ source: 'dsh-session', id: B_ID, pin: { n: 3 }, items: [{ n: 3, fp: textFingerprint(B_THREE.text) }] }] }
    const sessionC = [userEvent('C 问', { kind: 'user' }), userEvent('B 的回答', recallB), assistantEvent(`据 B [${CARRIER}#3]`)]
    const C_ID = 'session-C'
    const world = await chain({ mode: 'diff', provenance: true }, { sessions: { [C_ID]: sessionC }, ref: C_ID })
    const { h, setA } = world
    await h.step([h.mention('C 怎么说？')])
    h.say(`C 认为 [${cidOf('dsh-session', C_ID)}#3]`)
    expect(await h.step([])).toEqual([])
    setA(A_CHANGED())
    const out = await h.step([])
    expect(out).toHaveLength(1)
    const text = textOf(out[0])
    expect(text).toContain(`"ref":"${cidOf('dsh-session', C_ID)}"`)
    expect(text).toContain('"basis_changed":[2,3]')
    expect(text).toContain('"access":"none"')
    for (const hidden of [...secrets, CARRIER]) expect(text).not.toContain(hidden)
  })

  it('terminates when two sessions rest on each other', async () => {
    const link = (id: string, n: number) => ({ kind: 'reference-anything', form: 'recall', version: 1, references: [{ source: 'dsh-session', id, pin: { n: 3 }, items: [{ n, fp: 'x' }] }] })
    const world = await chain({ mode: 'diff', provenance: true }, { sessions: {
      [B_ID]: [userEvent('问', { kind: 'user' }), userEvent('A 的内容', link('session-A', 2)), assistantEvent('答')],
      'session-A': [userEvent('问', { kind: 'user' }), userEvent('B 的内容', link(B_ID, 2)), assistantEvent('答')],
    } })
    await world.h.step([world.h.mention('B 怎么说？')])
    world.h.say(`好 [${CARRIER}#2]`)
    const out = await world.h.step([])
    expect(Array.isArray(out)).toBe(true)
    expect((await world.h.step([])).length).toBeLessThanOrEqual(0)
  })
})

/** The real shape: B#1 embeds A#1..21, B#3 derives from A#3 and A#9; A then appends a human record and an assistant record. */
describe('basis changes: the real shape', () => {
  const A21 = () => Array.from({ length: 21 }, (_, index) => (index % 2 === 0 ? person(`问 ${index + 1}`) : model(`答 ${index + 1}`)))
  const REAL_B = () => [
    userEvent('A 的全部', recall(A21().map((item, index) => ({ n: index + 1, fp: textFingerprint(item.text) })), pinOf(A21()))),
    userEvent('预算多少', { kind: 'user' }),
    assistantEvent(`据 [${NOTES}#3] 和 [${NOTES}#9]`),
  ]
  const grown = (extra: ReturnType<typeof model>[]) => [...A21(), person('改成 8 万'), ...extra]
  const realWorld = async (coherence: CoherenceConfig, grantA: boolean) => {
    const world = await chain({ relevance: 'read-set', ...coherence }, { a: A21() as never, sessions: { [B_ID]: REAL_B() } })
    if (grantA) world.h.ctx.references.grantPlugin(READER, 'notes', 'doc')
    await world.h.step([world.h.mention('B 怎么说？')])
    return world
  }

  it('derives from exactly the cited records and keeps the object pin on every row', () => {
    const { main } = sessionDoc(B_ID, REAL_B() as never)
    expect(main[0]!.provenance?.embeds).toHaveLength(21)
    expect(main[2]!.provenance?.derives?.map(row => row.n)).toEqual([3, 9])
    expect(main[2]!.provenance?.derives?.every(row => row.pin?.n === 21)).toBe(true)
  })

  for (const [name, coherence, grant] of [
    ['mention mode (UNAUTHORIZED)', { mode: 'diff', provenance: true } as CoherenceConfig, false],
    ['world mode (OUT_OF_WORLD)', { mode: 'diff', provenance: true, access: 'world' } as CoherenceConfig, false],
  ] as const) {
    it(`A appends a human and an assistant record: the reader of B only is told B#1 and B#3 moved, access none, in ${name}`, async () => {
      const { h, setA } = await realWorld(coherence, grant)
      expect(await h.step([])).toEqual([])
      setA(grown([model('已记录')]) as never)
      const out = await h.step([])
      expect(out).toHaveLength(1)
      const text = textOf(out[0])
      const header = JSON.parse(text.split('\n')[1]!) as Record<string, unknown>
      expect(header).toMatchObject({ type: 'update', ref: CARRIER, basis_changed: [1, 3], access: 'none' })
      expect(header).not.toHaveProperty('basis')
      expect(header).not.toHaveProperty('next')
      for (const secret of ['改成 8 万', '问 1', NOTES, 'notes']) expect(text).not.toContain(secret)
      expect(JSON.stringify(out[0]!.source)).not.toContain(NOTES)
      expect(await h.step([])).toEqual([])
    })
  }

  it('a reader that may read A gets the versions, the added records, where to read, and the human words', async () => {
    const { h, setA } = await realWorld({ mode: 'diff', provenance: true }, true)
    setA(grown([model('已记录')]) as never)
    const out = await h.step([])
    expect(out).toHaveLength(1)
    const text = textOf(out[0])
    const header = JSON.parse(text.split('\n')[1]!) as Record<string, unknown>
    expect(header).toMatchObject({
      basis_changed: [1, 3],
      basis: [{ ref: `${CARRIER}#1`, from: `${NOTES}@21`, to: `${NOTES}@23`, added: [{ n: 22, role: 'user' }] }, { ref: `${CARRIER}#3`, from: `${NOTES}@21`, to: `${NOTES}@23`, added: [{ n: 22, role: 'user' }] }],
      next: { op: 'diff', ref: NOTES, from: 21, to: 23 },
    })
    expect(text).toContain('改成 8 万')
    expect(await h.step([])).toEqual([])
    expect(await h.stop()).toEqual([])
  })

  // The host stores B's session through JSON, and A's records come with the source's own human flag.
  for (const [name, says, told] of [
    ['cites B#1 (declared relevance): told, access none', `B 说预算是 5 万 [${CARRIER}#1]`, true],
    ['cites nothing (declared relevance): still told, a person\'s new words upstream are always pushed', 'B 说预算是 5 万。', true],
  ] as const) {
    it(`world mode, ungranted, metadata round-tripped through JSON, ${name}`, async () => {
      const world = await chain({ mode: 'diff', provenance: true, access: 'world' }, { a: A21() as never, sessions: { [B_ID]: JSON.parse(JSON.stringify(REAL_B())) } })
      await world.h.step([world.h.mention('B 怎么说？')])
      world.h.say(says)
      expect(await world.h.step([])).toEqual([])
      world.setA(grown([model('已记录')]) as never)
      const out = await world.h.step([])
      expect(told).toBe(true)
      expect(out).toHaveLength(1)
      expect(textOf(out[0])).toContain('"basis_changed":[1,3]')
      expect(textOf(out[0])).toContain('"access":"none"')
    })
  }

  it('a basis change that is only an edit of a used record, with nothing cited: no early event in diff mode, conservative in verify mode', async () => {
    const edited = () => { const next = A21(); next[2] = person('完全不同的第三句'); return next }
    const diff = await realWorld({ mode: 'diff', provenance: true, relevance: 'declared' }, false)
    diff.setA(edited() as never)
    expect(await diff.h.step([])).toEqual([])
    const verify = await realWorld({ mode: 'verify', provenance: true, relevance: 'declared' }, false)
    verify.setA(edited() as never)
    const [steer] = await verify.h.stop()
    expect(textOf(steer)).toContain('"type":"verify"')
    expect(textOf(steer)).toContain('"basis_changed":[1')
  })

  it('notice mode names the change without a body', async () => {
    const { h, setA } = await realWorld({ mode: 'notice', provenance: true }, true)
    setA(grown([model('已记录')]) as never)
    const text = textOf((await h.step([]))[0])
    expect(text).toContain('"basis_changed":[1,3]')
    expect(text).not.toContain('改成 8 万')
  })

  it('A appends only an assistant record: nothing for C', async () => {
    const { h, setA } = await realWorld({ mode: 'diff', provenance: true }, true)
    setA([...A21(), model('已记录')] as never)
    expect(await h.step([])).toEqual([])
    expect(await h.stop()).toEqual([])
  })

  it('A switched off: nothing', async () => {
    const { h, setA, setOff } = await realWorld({ mode: 'diff', provenance: true }, true)
    setOff(true)
    setA(grown([]) as never)
    // B's own embedded text is now hidden from C (the switch is checked), but no basis change is told.
    for (const message of await h.step([])) expect(textOf(message)).not.toContain('basis_changed')
  })

  it('an object rewritten in place is told with rewritten', async () => {
    const { h, setA } = await realWorld({ mode: 'diff', provenance: true }, true)
    const edited = A21()
    edited[2] = person('完全不同的第三句')
    setA([...edited, person('新问')] as never)
    const header = JSON.parse(textOf((await h.step([]))[0]).split('\n')[1]!) as Record<string, unknown>
    expect(header).toMatchObject({ rewritten: true })
  })
})

describe('unauthorized relay', () => {
  const view = async (grant: boolean, provenance: boolean) => {
    const { h } = await chain({ mode: 'diff', provenance })
    if (grant) h.ctx.references.grantPlugin(READER, 'notes', 'doc')
    const out = await h.step([h.mention('B 怎么说？')])
    return out.map(message => textOf(message)).join('\n')
  }

  it('replaces A\'s verbatim content in B with a notice when C has no grant for A, and never shows A\'s text', async () => {
    const shown = await view(false, true)
    expect(shown).toContain(NO_ACCESS_NOTICE)
    expect(shown).not.toContain(A_OLD)
    expect(shown).toContain('预算多少') // B's own prompt is still B's to share
  })

  it('shows it when C may read A as well', async () => {
    const shown = await view(true, true)
    expect(shown).toContain(A_OLD)
    expect(shown).not.toContain(NO_ACCESS_NOTICE)
  })

  it('without the provenance mechanism the reader cannot prove it may read A, so B\'s embedded content stays hidden', async () => {
    const shown = await view(true, false)
    expect(shown).not.toContain(A_OLD)
    expect(shown).toContain(NO_ACCESS_NOTICE)
  })
})

describe('the source obeys the usual switches and grants', () => {
  it('needs a grant from the user to read, and its own switch is rechecked on every call', async () => {
    const { h } = await chain({ mode: 'diff', provenance: true })
    const plugin = h.ctx.references.plugin('dsh-session')!
    const call = { budget: 16_384, signal: new AbortController().signal, cwd: process.cwd() }
    await expect(h.ctx.references.assertPluginGranted({ id: 'stranger', header: {}, snapshotEvents: () => [] } as never, plugin, B_ID, call)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(h.ctx.references.assertPluginGranted({ id: READER, header: {}, snapshotEvents: () => [] } as never, plugin, B_ID, call)).resolves.toBeUndefined()
    expect(((await plugin.read(B_ID, {}, call)) as unknown as { content: unknown[] }).content).toHaveLength(3)
    await h.ctx.references.updateSettings('dsh-session', { enabled: false })
    await expect(plugin.read(B_ID, {}, call)).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
    await expect(plugin.probe!(B_ID)).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
  })

  it('uses the session event stream as its change token for a live session and none for a cold one', async () => {
    const { h } = await chain({ mode: 'diff', provenance: true })
    const plugin = h.ctx.references.plugin('dsh-session')!
    expect(await plugin.probe!(B_ID)).toBeUndefined()
    emit(h.ctx, 'session/event', { id: B_ID }, {})
    const one = await plugin.probe!(B_ID)
    expect(one).toBe('live:1')
    emit(h.ctx, 'session/event', { id: B_ID }, {})
    expect(await plugin.probe!(B_ID)).toBe('live:2')
  })
})
