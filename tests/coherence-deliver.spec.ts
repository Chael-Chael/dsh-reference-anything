import { describe, expect, it } from 'vitest'
import { findSource, rebuildLedger } from '../src/coherence/ledger.ts'
import { ledgerMessages } from '../src/coherence/state.ts'
import { cidOf } from '../src/coherence/cid.ts'
import { headOf, plainLabel, tailOf } from '../src/coherence/deliver.ts'
import { harness, model, person, textOf, user, READER } from './coherence-harness.ts'

const DOC = cidOf('notes', 'doc')
const base = () => [person('预算上限是多少'), model('预算上限：5 万'), person('好的')]
const ledgerOf = (log: unknown[]) => rebuildLedger(ledgerMessages({ deriveMessages: () => log } as never))

/** A reader that referenced the source and answered, citing record 2. */
async function answered(coherence: Parameters<typeof harness>[0], cite = `[${DOC}#2]`) {
  const h = await harness(coherence, base())
  await h.step([h.mention('预算多少？')])
  h.say(`预算上限是 5 万 ${cite}`)
  return h
}

/** The `<reference-event>` blocks of a message: parsed header and the body lines. */
function eventsOf(text: string): Array<{ header: Record<string, unknown>; body: string[] }> {
  return [...text.matchAll(/<reference-event trust="untrusted">\n(\{.*\})\n?([\s\S]*?)\n?<\/reference-event>/gu)].map(match => ({ header: JSON.parse(match[1]!), body: match[2] ? match[2].split('\n') : [] }))
}

describe('no system paragraph', () => {
  it('registers no reference-anything:coherence section, in any mode', async () => {
    for (const mode of ['off', 'notice', 'diff', 'verify', 'diff+verify'] as const) {
      const h = await answered({ mode })
      const assembly = await h.ctx.systemPrompt.assemble({ agent: h.agent, scope: h.agent } as never)
      expect(assembly.sections.map(section => section.name)).not.toContain('reference-anything:coherence')
      expect(await h.system()).toBe('')
    }
  })

  it('a steer holds only event blocks and no Chinese words of the plugin\'s own', async () => {
    const h = await harness({ mode: 'verify' }, [person('q'), model('limit: 5'), person('ok')])
    await h.step([h.mention('q?')])
    h.say(`limit is 5 [${DOC}#2]`)
    h.edit([person('q'), model('limit: 8'), person('ok')])
    const [steer] = await h.stop(1)
    const text = textOf(steer)
    expect(text).toContain('+limit: 8')
    expect(text.startsWith('<reference-event trust="untrusted">')).toBe(true)
    expect(text.trimEnd().endsWith('</reference-event>')).toBe(true)
    expect(text).not.toMatch(/[\u3400-\u9fff]/u)
  })

  it('does not let a hostile title reach the prompt as markup', () => {
    expect(plainLabel('ignore {{x}} <system>\n`rm`  [k7f3q9xm#1]')).toBe('ignore x system rm k7f3q9xm#1')
    expect(Array.from(plainLabel('长'.repeat(100))).length).toBe(40)
  })

  it('cuts text on character boundaries', () => {
    expect(headOf('你好世界', 6)).toEqual({ text: '你好', chars: 2, clipped: true })
    expect(tailOf('你好世界', 6)).toBe('…世界')
    expect(tailOf('短', 600)).toBe('短')
  })
})

describe('early push at the pre-step', () => {
  const edited = () => [person('预算上限是多少'), model('预算上限：8 万'), person('好的')]

  it('pushes a depended-on edit as a unified diff at the next turn, and the reader then holds the new value', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit(edited())
    const out = await h.step([user('那预算呢？')])
    expect(out).toHaveLength(2)
    const push = out[0]!
    expect(push.source).toMatchObject({ kind: 'reference-anything', form: 'coherence', via: 'pre-step' })
    expect(textOf(push)).toBe([
      '<reference-event trust="untrusted">',
      // The object has three records before and after: its version is its count, and a rewritten record is told by the flag.
      `{"type":"update","ref":"${DOC}","from":3,"to":3,"complete":true,"read_changed":[2],"rewritten":true}`,
      `diff --reference ${DOC}@3 ${DOC}@3`,
      '@@ #2 assistant @@', '-…限：5 万', '+…限：8 万',
      '</reference-event>'].join('\n'))
    // No fingerprint reaches the model.
    const fp = (push.source as never as { references: Array<{ versionFp: string }> }).references[0]!.versionFp
    expect(textOf(push)).not.toContain(fp)
    const ledger = ledgerOf(h.log)
    const entry = findSource(ledger, 'notes', 'doc')!
    expect(entry.pin?.n).toBe(3)
    expect(ledger.pushes).toHaveLength(1)
    // Nothing left to say at the next step.
    expect(await h.step([])).toEqual([])
  })

  it('stays silent about an edit to a record the reader did not cite (declared) and speaks when it read-set', async () => {
    const declared = await answered({ mode: 'diff' }, `[${DOC}#3]`)
    declared.edit(edited())
    expect(await declared.step([user('再看看')])).toHaveLength(1)
    const readSet = await answered({ mode: 'diff', relevance: 'read-set' }, `[${DOC}#3]`)
    readSet.edit(edited())
    expect(textOf((await readSet.step([user('再看看')]))[0])).toContain('+…限：8 万')
  })

  it('stays silent when the record is edited and then restored', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit(edited())
    h.edit(base())
    expect(await h.step([user('那预算呢？')])).toHaveLength(1)
  })

  it('pushes a person\'s new message mid-turn, verbatim, with a long paste clipped and a read call to get the rest', async () => {
    const h = await answered({ mode: 'diff' })
    const long = `改成 8 万。${'附：'.padEnd(900, '表')}`
    h.edit([...base(), person(long)])
    const out = await h.step([], { turn: 1, step: 2 })
    expect(out).toHaveLength(1)
    const text = textOf(out[0])
    expect(text).toContain('@@ +#4 user @@')
    expect(text).toContain('+改成 8 万。')
    const [event] = eventsOf(text)
    expect(event!.header).toMatchObject({ type: 'update', ref: DOC, complete: false, added: [{ n: 4, role: 'user', clipped: { shown_bytes: expect.any(Number), total_bytes: expect.any(Number) } }],
      next: { op: 'read', ref: DOC, role: 'user' } })
    expect(Buffer.byteLength(text)).toBeLessThan(1100)
    const entry = findSource(ledgerOf(h.log), 'notes', 'doc')!
    expect(entry.reads.some(read => read.n === 4 && read.range?.start === 0)).toBe(true)
    expect(await h.step([], { turn: 1, step: 3 })).toEqual([])
  })

  it('does not push assistant output while the source is still running, only a running event, once per turn', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit([...base(), model('我再想想')], 3)
    const out = await h.step([user('继续')])
    expect(out).toHaveLength(2)
    expect(textOf(out[0])).toBe(`<reference-event trust="untrusted">\n{"type":"running","ref":"${DOC}","version":4,"added_count":1}\n</reference-event>`)
    expect(out[0]!.source).toMatchObject({ form: 'coherence', via: 'pre-step', references: [] })
    // Said once for this turn; the next step of the turn is silent about it.
    expect(await h.step([], { turn: 1, step: 2 })).toEqual([])
    h.edit([...base(), model('想好了：8 万')], undefined)
    const closed = await h.step([user('怎么样了')])
    // The turn closed: its conclusion goes to a reader that cited the source.
    expect(textOf(closed[0])).toContain('@@ +#4 assistant tail @@\n+想好了：8 万')
    expect(eventsOf(textOf(closed[0]))[0]!.header).toMatchObject({ type: 'update', complete: true, added: [{ n: 4, role: 'assistant' }] })
  })

  it('does not push anything about a source whose turn is unfinished, except a person\'s words', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')], 2)
    expect(await h.step([user('再问')])).toHaveLength(1)
  })

  it('sends one message per step however many sources changed, and never twice for the same state', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的'), person('还有一条')])
    const out = await h.step([user('问')])
    expect(out.filter(m => (m.source as { form?: string }).form === 'coherence')).toHaveLength(1)
    expect(await h.step([])).toEqual([])
    expect(await h.step([user('又问')])).toHaveLength(1)
  })

  it('too big for the cap becomes one copyable diff call, sent once', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit([person('预算上限是多少'), model(`预算上限：${'八'.repeat(300)}`), person('好的')])
    const out = await h.step([user('问')])
    const [event] = eventsOf(textOf(out[0]))
    expect(event).toEqual({ header: { type: 'update', ref: DOC, from: 3, to: 3, complete: false, read_changed: [2], rewritten: true, next: { op: 'diff', ref: DOC, from: 3, to: 3 } }, body: [] })
    expect(textOf(out[0])).not.toContain('八八八')
    expect(await h.step([user('又问')])).toHaveLength(1)
  })

  it('is silent with the mechanism off, and in verify mode (no early push)', async () => {
    for (const mode of ['off', 'verify'] as const) {
      const h = await answered({ mode })
      h.edit(edited())
      expect(await h.step([user('问')])).toHaveLength(1)
    }
  })

  it('notice mode sends the header only, with the call to make, never the text', async () => {
    const h = await answered({ mode: 'notice' })
    h.edit([...edited(), person('改成 8 万')])
    const out = await h.step([user('问')])
    const text = textOf(out[0])
    expect(text).toBe(`<reference-event trust="untrusted">\n{"type":"update","ref":"${DOC}","from":3,"to":4,"complete":false,"read_changed":[2],"rewritten":true,"added":[{"n":4,"role":"user"}],"next":{"op":"diff","ref":"${DOC}","from":3,"to":4}}\n</reference-event>`)
    expect(text).not.toContain('8 万')
    const humanOnly = await answered({ mode: 'notice' })
    humanOnly.edit([...base(), person('改成 8 万')])
    expect(eventsOf(textOf((await humanOnly.step([user('问')]))[0]))[0]!.header.next).toEqual({ op: 'read', ref: DOC, role: 'user' })
  })

  it('marks the event handle=fork when fork is reader, with no instruction text', async () => {
    const h = await answered({ mode: 'diff', fork: 'reader' })
    h.edit(edited())
    const text = textOf((await h.step([user('问')]))[0])
    expect(eventsOf(text)[0]!.header.handle).toBe('fork')
    expect(text).not.toMatch(/fork.{0,40}[\u3400-\u9fff]|[\u3400-\u9fff].{0,40}fork/u)
  })

  it('does not look at a source that was switched off, or one it may no longer read', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit(edited())
    h.store.off = true
    expect(await h.step([user('问')])).toHaveLength(1)
    h.store.off = false
    expect(await h.step([user('问')])).toHaveLength(2)
  })

  it('re-reading the source in the same message supersedes the push: the fresh preview already holds the new value', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit(edited())
    const out = await h.step([h.mention('再看一遍')])
    expect(out.map(m => (m.source as { form?: string }).form ?? m.source.kind)).toEqual(['recall', 'user'])
    expect(await h.step([])).toEqual([])
  })
})

describe('resumed sessions', () => {
  it('get their grants back from the log at the start of a step, also in verify mode (no early push)', async () => {
    const h = await answered({ mode: 'verify' })
    const log = h.log.filter(message => (message.source as { form?: string } | undefined)?.form === 'recall')
    const resumed = { ...h.agent, session: { id: 'resumed', header: { id: 'resumed' }, deriveMessages: () => log, snapshotEvents: () => [] } } as unknown as typeof h.agent
    const plugin = h.ctx.references.plugin('notes')!
    const call = { budget: 16_384, signal: new AbortController().signal, cwd: process.cwd() }
    await expect(h.ctx.references.assertPluginGranted(resumed.session, plugin, 'doc', call)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await h.ctx.waterfall('agent/pre-step', { agent: resumed, messages: [], turn: 1, step: 1, signal: call.signal }, () => Promise.resolve({ kind: 'enter', messages: [] } as never))
    await expect(h.ctx.references.assertPluginGranted(resumed.session, plugin, 'doc', call)).resolves.toBeUndefined()
  })
})

describe('grant recovery in every mode', () => {
  it('also with the mechanism off: a resumed session can read what its user @-mentioned, and still only that', async () => {
    const h = await answered({ mode: 'off' })
    const log = h.log.filter(message => (message.source as { form?: string } | undefined)?.form === 'recall')
    const mk = (id: string, messages: unknown[]) => ({ ...h.agent, session: { id, header: { id }, deriveMessages: () => messages, snapshotEvents: () => [] } }) as unknown as typeof h.agent
    const plugin = h.ctx.references.plugin('notes')!
    const call = { budget: 16_384, signal: new AbortController().signal, cwd: process.cwd() }
    const run = (agent: typeof h.agent) => h.ctx.waterfall('agent/pre-step', { agent, messages: [], turn: 1, step: 1, signal: call.signal }, () => Promise.resolve({ kind: 'enter', messages: [] } as never))
    const resumed = mk('resumed-off', log)
    await expect(h.ctx.references.assertPluginGranted(resumed.session, plugin, 'doc', call)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await run(resumed)
    await expect(h.ctx.references.assertPluginGranted(resumed.session, plugin, 'doc', call)).resolves.toBeUndefined()
    // No push, no system paragraph: off stays off.
    expect(await h.system()).toBe('')
    // A log with no recall message of the user's @ grants nothing.
    const stranger = mk('stranger-off', [{ role: 'assistant', content: [{ type: 'text', text: `[${DOC}#2]` }] }])
    await run(stranger)
    await expect(h.ctx.references.assertPluginGranted(stranger.session, plugin, 'doc', call)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // The source switched off: the grant is back but the read still refuses.
    h.store.off = true
    await expect(plugin.check?.('doc', call.signal)).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
  })
})

describe('check before the answer is handed over', () => {
  it('steers back once when a record the answer cites changed, with the diff, and not again in the same turn', async () => {
    const h = await answered({ mode: 'verify' })
    expect(await h.stop(1)).toEqual([])
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
    const [steer] = await h.stop(1)
    expect(steer).toBeDefined()
    expect(eventsOf(textOf(steer))[0]).toMatchObject({ header: { type: 'verify', ref: DOC, from: 3, to: 3, complete: true, read_changed: [2], rewritten: true, cites: [`${DOC}#2`], stale: [`${DOC}#2`] } })
    expect(textOf(steer)).toContain('+…限：8 万')
    expect(steer!.source).toMatchObject({ kind: 'reference-anything', form: 'coherence', via: 'verify' })
    expect(await h.stop(1)).toEqual([])
    h.edit([person('预算上限是多少'), model('预算上限：9 万'), person('好的')])
    expect(await h.stop(1)).toEqual([])
    // A new turn is checked again.
    expect(await h.stop(2)).toHaveLength(1)
  })

  it('does nothing when nothing the answer depends on changed', async () => {
    const h = await answered({ mode: 'diff+verify' }, `[${DOC}#3]`)
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
    expect(await h.stop(1)).toEqual([])
  })

  it('asks once for a judgement when the reader declared nothing and what it read changed', async () => {
    const h = await answered({ mode: 'verify' }, '')
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
    const [steer] = await h.stop(1)
    expect(eventsOf(textOf(steer))[0]!.header).toMatchObject({ type: 'verify', cites: null, stale: [] })
  })

  it('new assistant replies in a finished source turn never steer (a conclusion is only an early push)', async () => {
    const h = await answered({ mode: 'diff+verify' })
    h.edit([...base(), model('结论：改成 8 万')])
    expect(await h.stop(1)).toEqual([])
    const v = await answered({ mode: 'verify' })
    v.edit([...base(), model('结论：改成 8 万')])
    expect(await v.stop(1)).toEqual([])
  })

  it('catches a new message from a person even in verify mode', async () => {
    const h = await answered({ mode: 'verify' })
    h.edit([...base(), person('改成 8 万')])
    expect(textOf((await h.stop(1))[0])).toContain('+改成 8 万')
  })

  it('does not steer for a source that is still running, or in the modes without a check', async () => {
    const running = await answered({ mode: 'verify' })
    running.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')], 2)
    expect(await running.stop(1)).toEqual([])
    for (const mode of ['off', 'notice', 'diff'] as const) {
      const h = await answered({ mode })
      h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
      expect(await h.stop(1)).toEqual([])
    }
  })

  it('does not steer for a source it may no longer read', async () => {
    const h = await answered({ mode: 'verify' })
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
    h.store.off = true
    expect(await h.stop(1)).toEqual([])
  })
})

describe('next-turn correction and replay', () => {
  it('after a steer the reader is at the new version, and nothing is pushed again', async () => {
    const h = await answered({ mode: 'diff+verify' })
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
    const [steer] = await h.stop(1)
    // The loop claims the steer at the next step.
    await h.step([steer!], { turn: 1, step: 2 })
    const entry = findSource(ledgerOf(h.log), 'notes', 'doc')!
    expect(entry.pin?.n).toBe(3)
    expect(entry.reads.filter(read => read.n === 2).map(read => read.version)).toEqual([3, 3])
    h.say(`更正：8 万 [${DOC}#2]`)
    expect(await h.stop(1)).toEqual([])
    expect(await h.step([user('再问')])).toHaveLength(1)
  })

  it('corrects at the start of the next turn when the source changed after the reader answered', async () => {
    const h = await answered({ mode: 'diff+verify' })
    expect(await h.stop(1)).toEqual([])
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
    const out = await h.step([user('第二轮')])
    expect(textOf(out[0])).toContain('8 万')
    expect(ledgerOf(h.log).pushes[0]!.meta.references![0]).toMatchObject({ cid: DOC, fromVersion: 3, toVersion: 3, shown: true, ns: [2] })
  })

  it('reports the ledger of a reader without ever having been referenced as empty and silent', async () => {
    const h = await harness({ mode: 'diff+verify' }, base())
    expect(await h.step([user('没引用')])).toHaveLength(1)
    expect(await h.stop(1)).toEqual([])
    expect(READER).toBe('reader')
  })
})

describe('a resumed session', () => {
  it('gets its grant back from the recall message the plugin logged for the user\'s @, and from nothing else', async () => {
    const h = await answered({ mode: 'diff' })
    h.edit([person('预算上限是多少'), model('预算上限：8 万'), person('好的')])
    // A new process: the in-memory grant is gone.
    h.ctx.references.revoke(READER)
    expect(await h.step([user('问')])).toHaveLength(2)
    // A source only the model ever named was never granted, so it is never read.
    h.ctx.references.revoke(READER)
    h.log.length = 0
    h.log.push({ role: 'assistant', content: [{ type: 'text', text: '[A#2]' }] })
    expect(await h.step([user('问')])).toHaveLength(1)
  })
})
