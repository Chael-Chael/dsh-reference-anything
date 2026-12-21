import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localLocatorId, type LocalLocator } from '../src/local-locator.ts'
import { localReferencePlugin } from '../src/sources/local-agent/reference.ts'
import { ALL_LOCAL_AGENTS } from '../src/wire.ts'
import { findSource, rebuildLedger } from '../src/coherence/ledger.ts'
import { ledgerMessages } from '../src/coherence/state.ts'
import { cidOf } from '../src/coherence/cid.ts'
import { harness, textOf, user, type Harness } from './coherence-harness.ts'

const id = 'codex:sample.jsonl'
const DOC = cidOf('local', id)
const event = (type: string) => ({ type: 'event_msg', payload: { type } })
const message = (role: string, text: string) => ({ type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } })
/** A person's typed input is announced by a user event after its response item; `injected()` rows have none. */
const typedEvent = (row: unknown) => {
  const payload = (row as { type?: string; payload?: { type?: string; role?: string; injected?: boolean; content?: Array<{ text: string }> } }).payload
  return (row as { type?: string }).type === 'response_item' && payload?.type === 'message' && payload.role === 'user' && !('injected' in payload)
    ? [{ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: payload.content![0]!.text }] } } }] : []
}
const lines = (...rows: unknown[]) => rows.flatMap(row => [row, ...typedEvent(row)]).map(row => JSON.stringify(row)).join('\n') + '\n'
const head = { type: 'session_meta', payload: { id: 'sample' } }

let root: string, locator: LocalLocator, h: Harness
const append = async (...rows: unknown[]) => writeFile(locator.path, await readFile(locator.path, 'utf8') + lines(...rows))

async function start(coherence: Parameters<typeof harness>[0]) {
  h = await harness(coherence, [], { source: {
    ref: { source: 'local', id },
    register(ctx) {
      const prefs = { enabledAgents: [...ALL_LOCAL_AGENTS], agentDirectories: {} }
      ctx.provide('referenceLocalAgents', {
        preferences: { get: () => prefs }, namedRoots: () => [{ path: root }],
        referenceDirectory: async () => ({ items: [{ ref: { source: 'local-agent', id: localLocatorId(locator) }, label: 'Sample', updatedAt: 1 }], warnings: [] }),
        discoveryPolicy: () => ({ roots: [{ kind: 'codex', path: root }], scope: 'all' }),
      })
      ctx.references.registerPlugin(localReferencePlugin(ctx))
    },
  } })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coherence-integration-'))
  locator = { source: 'codex', path: join(root, 'sample.jsonl'), sessionId: 'sample' }
  await writeFile(locator.path, lines(head, event('task_started'), message('user', 'what is the budget'), message('assistant', 'the budget is 50k'), event('task_complete')))
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('@ a real Codex log, then the log changes', () => {
  it('pushes the person\'s correction at the next pre-step, and the reader is then at the new version', async () => {
    await start({ mode: 'diff+verify' })
    const first = await h.step([h.mention('what is the budget?')])
    expect(first.map(m => m.source.kind)).toEqual(['reference-anything', 'user'])
    h.say(`The budget is 50k [${DOC}#2]`)
    expect(await h.stop(1)).toEqual([])
    expect(await h.system()).toBe('')

    // The person corrects the source Agent; the Agent starts a new turn and is still working.
    await append(event('task_started'), message('user', 'make it 80k'), message('assistant', 'working on it'))
    const second = await h.step([user('and now?')])
    const push = second.find(m => (m.source as { form?: string }).form === 'coherence')!
    expect(textOf(push)).toContain('@@ +#3 user @@\n+make it 80k')
    expect(textOf(push)).toContain(`"added":[{"n":3,"role":"user"}]`)
    expect(textOf(push)).not.toContain('working on it')
    expect(second.at(-1)).toBe(second.find(m => m.source.kind === 'user'))

    // Still running: nothing more, and the running output was announced once with the push.
    expect(await h.step([], { step: 2 })).toEqual([])

    // The source finishes after rewriting nothing the reader read; the reader cited A, so the conclusion arrives at the next turn.
    await append(message('assistant', 'budget is now 80k'), event('task_complete'))
    h.say(`Noted [${DOC}#2]`)
    const third = await h.step([user('final?')])
    expect(textOf(third[0])).toContain('budget is now 80k')

    const ledger = rebuildLedger(ledgerMessages(h.agent.session as never))
    const entry = findSource(ledger, 'local', id)!
    expect(entry.pin?.n).toBe(5)
    expect(ledger.pushes).toHaveLength(2)
    expect(entry.tail).toBe(5)
    // After the pushes nothing is left to correct.
    expect(await h.step([], { step: 2 })).toEqual([])
    expect(await h.stop(3)).toEqual([])
  })

  it('verify steers back once for an edit of a cited record and not for what was merely appended', async () => {
    await start({ mode: 'verify' })
    await h.step([h.mention('what is the budget?')])
    h.say(`The budget is 50k [${DOC}#2]`)
    await append(event('task_started'), message('user', 'unrelated chatter'), message('assistant', 'ok'), event('task_complete'))
    const [soft] = await h.stop(1)
    // A new person's message is always passed on; the reader cited the source, so it is not a guess.
    expect(textOf(soft)).toContain('+unrelated chatter')
    expect(textOf(soft)).toContain('"type":"verify"')
    expect(textOf(soft)).toContain(`"cites":["${DOC}#2"]`)
    expect(await h.stop(1)).toEqual([])
    await h.step([soft!], { turn: 1, step: 2 })
    await writeFile(locator.path, lines(head, event('task_started'), message('user', 'what is the budget'), message('assistant', 'the budget is 80k'), event('task_complete'),
      event('task_started'), message('user', 'unrelated chatter'), message('assistant', 'ok'), event('task_complete')))
    const [hard] = await h.stop(2)
    expect(textOf(hard)).toContain('+…budget is 80k')
    expect(textOf(hard)).toContain(`"stale":["${DOC}#2"]`)
    await h.step([hard!], { turn: 2, step: 2 })
    expect(findSource(rebuildLedger(ledgerMessages(h.agent.session as never)), 'local', id)!.reads.filter(read => read.n === 2).map(read => read.version).at(-1)).toBeGreaterThan(1)
  })

  it('stays quiet when the Agent switch is off', async () => {
    await start({ mode: 'diff+verify' })
    await h.step([h.mention('budget?')])
    h.say(`50k [${DOC}#2]`)
    await append(event('task_started'), message('user', 'make it 80k'))
    h.ctx.get('referenceLocalAgents')!.preferences.get().enabledAgents.length = 0
    expect((await h.step([user('again')])).filter(m => (m.source as { form?: string }).form === 'coherence')).toEqual([])
    expect(await h.stop(2)).toEqual([])
  })
})
