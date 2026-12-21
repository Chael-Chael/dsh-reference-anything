import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ReferenceRuntime from '../src/index.ts'
import * as tool from '../src/tool.ts'
import { localLocatorId, type LocalLocator } from '../src/local-locator.ts'
import { localReferencePlugin } from '../src/sources/local-agent/reference.ts'
import { ALL_LOCAL_AGENTS } from '../src/wire.ts'
import { cidOf } from '../src/coherence/cid.ts'
import { formatReferenceMention } from '../src/uri.ts'

const id = 'codex:sample.jsonl'
const LOCAL = cidOf('local', id)
const TOOLS = cidOf('local', `${id}>tools`)
let root: string, ctx: Context, locator: LocalLocator
let messages: Array<Record<string, unknown>> = [], events: Array<Record<string, unknown>> = []
const message = (role: string, text: string) => ({ type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } })
/** A person's typed input is announced by a user event after its response item; `injected()` rows have none. */
const typedEvent = (row: unknown) => {
  const payload = (row as { type?: string; payload?: { type?: string; role?: string; injected?: boolean; content?: Array<{ text: string }> } }).payload
  return (row as { type?: string }).type === 'response_item' && payload?.type === 'message' && payload.role === 'user' && !('injected' in payload)
    ? [{ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: payload.content![0]!.text }] } } }] : []
}
const lines = (...rows: unknown[]) => rows.flatMap(row => [row, ...typedEvent(row)]).map(row => JSON.stringify(row)).join('\n') + '\n'
const head = { type: 'session_meta', payload: { id: 'sample' } }
const session = () => ({ id: 'local-reader', header: { cwd: process.cwd() }, deriveMessages: () => [...messages], snapshotEvents: () => [...events] })

async function mount(coherence: { pinnedReads: boolean }) {
  ctx = new Context()
  await ctx.plugin(ReferenceRuntime, { coherence: { mode: 'diff', ...coherence } })
  const prefs = { enabledAgents: [...ALL_LOCAL_AGENTS], agentDirectories: {} }
  ctx.provide('referenceLocalAgents', {
    preferences: { get: () => prefs }, namedRoots: () => [{ path: root }],
    referenceDirectory: async () => ({ items: [{ ref: { source: 'local-agent', id: localLocatorId(locator) }, label: 'Sample', updatedAt: 1 }], warnings: [] }),
    discoveryPolicy: () => ({ roots: [{ kind: 'codex', path: root }], scope: 'all' }),
  })
  ctx.references.registerPlugin(localReferencePlugin(ctx))
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  await ctx.plugin(tool, {})
  ctx.references.grantPlugin('local-reader', 'local', id)
  events.push({ type: 'user/message', data: { content: [{ type: 'text', text: formatReferenceMention({ source: 'local', id }, 'Sample') }] } })
}
async function run(args: unknown, remembered = true) {
  const result = await ctx.tools.execute({ agent: { session: session() } as never, signal: new AbortController().signal, callId: 'c' as never, name: 'reference', arguments: JSON.parse(JSON.stringify(args)) })
  if (remembered && !result.isError) {
    const msg = { id: `m${messages.length}`, role: 'tool', content: result.content, source: { kind: 'tool', callId: 'c' } }
    messages.push(msg); events.push({ type: 'tool/result', data: { message: msg, meta: result.meta } })
  }
  return result
}
const text = (result: { content: readonly { type: string; text?: string }[] }) => result.content.flatMap(block => block.type === 'text' ? [block.text ?? ''] : []).join('')
const page = (result: { value?: unknown }) => result.value as { records: Array<{ n: number; role: string; text: string; state?: string }>; next: Record<string, unknown> | null; notice?: string; version: number }

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coherence-local-'))
  locator = { source: 'codex', path: join(root, 'sample.jsonl'), sessionId: 'sample' }
  messages = []; events = []
  await writeFile(locator.path, lines(head, message('user', 'first question'), message('assistant', 'first answer'), message('user', 'second question'), message('assistant', 'second answer')))
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('pinned reads on a local session log', () => {
  const append = async (...rows: unknown[]) => { const { readFile } = await import('node:fs/promises'); await writeFile(locator.path, await readFile(locator.path, 'utf8') + lines(...rows)) }
  const rewritten = () => writeFile(locator.path, lines(head, message('user', 'first question, edited'), message('assistant', 'first answer'), message('user', 'second question'), message('assistant', 'second answer')))

  it('continues the old version when the log only grew by a new turn', async () => {
    await mount({ pinnedReads: true })
    const first = await run({ op: 'read', ref: LOCAL, limit: 2 })
    expect(page(first).records.map(item => item.n)).toEqual([1, 2])
    expect(page(first).next).toMatchObject({ op: 'read', ref: `${LOCAL}#3-4`, limit: 2, cursor: expect.any(String) })
    await append(message('user', 'third question'), message('assistant', 'third answer'))
    const second = await run(page(first).next)
    expect(page(second).records.map(item => [item.n, item.text])).toEqual([[3, 'second question'], [4, 'second answer']])
    expect(page(second)).toMatchObject({ next: null, notice: `2 records changed since this read began; {"op":"diff","ref":"${LOCAL}"} shows them.` })
  })

  it('rebuilds the old last assistant record when the log kept growing inside it', async () => {
    await mount({ pinnedReads: true })
    const first = await run({ op: 'read', ref: LOCAL, limit: 3 })
    await append(message('assistant', 'and one more thought'))
    const second = await run(page(first).next)
    expect(page(second).records).toMatchObject([{ n: 4, role: 'assistant', text: 'second answer' }])
    expect(page(second).notice).toContain('1 records changed since this read began')
  })

  it('reads on at the current version when an earlier record was rewritten, pinned or not, and says the version changed', async () => {
    for (const pinnedReads of [true, false]) {
      messages = []
      await mount({ pinnedReads })
      await writeFile(locator.path, lines(head, message('user', 'first question'), message('assistant', 'first answer'), message('user', 'second question'), message('assistant', 'second answer')))
      const first = await run({ op: 'read', ref: LOCAL, limit: 2 })
      await rewritten()
      const second = await run(page(first).next)
      expect(second.isError, text(second)).not.toBe(true)
      expect(page(second).records.map(item => [item.n, item.text])).toEqual([[3, 'second question'], [4, 'second answer']])
      expect(page(second).notice).toMatch(/version changed from 1 to 2|the source changed since this cursor/u)
    }
  })

  it('marks nothing when the log has no turn-boundary events', async () => {
    await mount({ pinnedReads: true })
    expect(page(await run({ op: 'read', ref: LOCAL }, false)).records.some(item => 'state' in item)).toBe(false)
  })
})

describe('check and diff on a local session', () => {
  it('compares what was read with the log as it is now, through the source\'s own records', async () => {
    await mount({ pinnedReads: false })
    await run({ op: 'read', ref: LOCAL })
    await writeFile(locator.path, lines(head, message('user', 'first question'), message('assistant', 'first answer'), message('user', 'second question, revised'), message('assistant', 'second answer')))
    const check = (await run({ op: 'check' }, false)).value as { events: Array<Record<string, unknown>> }
    expect(check.events).toEqual([{ type: 'update', ref: LOCAL, from: 4, to: 4, complete: false, read_changed: [3], rewritten: true, next: { op: 'diff', ref: LOCAL, from: 4, to: 4 } }])
    const diff = (await run({ op: 'diff', ref: LOCAL })).value as { diff: string; next: unknown }
    expect(diff.diff).toContain('@@ #3 user @@\n-second question\n+second question, revised')
    expect(diff.next).toBeNull()
  })

  it('stops comparing the moment the Agent switch is turned off', async () => {
    await mount({ pinnedReads: false })
    await run({ op: 'read', ref: LOCAL })
    ctx.get('referenceLocalAgents')!.preferences.get().enabledAgents.length = 0
    const denied = await run({ op: 'check', ref: LOCAL }, false)
    expect(denied.isError).toBe(true)
    expect(text(denied)).toContain('SOURCE_DISABLED')
  })
})

describe('tool records of a local session', () => {
  it('come back as status tag, head and tail, read by the cid of the child', async () => {
    await mount({ pinnedReads: false })
    const output = `${'S'.repeat(500)}${'m'.repeat(3000)}${'E'.repeat(500)}`
    await writeFile(locator.path, lines(head, message('user', 'run it'),
      { type: 'response_item', payload: { type: 'function_call', call_id: 'c1', name: 'bash', arguments: '{"cmd":"ls"}' } },
      { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output } }, message('assistant', 'done')))
    const listed = (await run({ op: 'list', ref: LOCAL }, false)).value as { items: Array<{ ref: string; title: string }> }
    expect(listed.items.map(item => item.ref)).toContain(TOOLS)
    const result = await run({ op: 'read', ref: TOOLS }, false)
    const rows = page(result).records.map(item => item.text)
    const long = rows.find(row => row.includes('omitted'))!
    expect(long).toMatch(/^\[result[^\]]*\] S{400}\n\[… omitted \d+ chars; search this record for the part you need …\]\nE{400}$/u)
    expect(long).not.toContain('mmm')
  })
})

describe('turn boundaries, probe and human flag of a Codex log', () => {
  const event = (type: string) => ({ type: 'event_msg', payload: { type } })
  const call = () => ({ budget: 16_384, signal: new AbortController().signal, cwd: process.cwd() })
  const records = async () => ctx.references.plugin('local')!.records!(id, call())
  const write = (...rows: unknown[]) => writeFile(locator.path, lines(head, ...rows))

  it('says which records a person wrote, from the log\'s structure', async () => {
    await mount({ pinnedReads: false })
    const found = await records()
    expect(found.items.map(item => [item.n, item.role, item.human])).toEqual([[1, 'user', true], [2, 'assistant', false], [3, 'user', true], [4, 'assistant', false]])
  })

  it('injected context and a pasted-looking line are not human, a typed message is', async () => {
    await mount({ pinnedReads: false })
    const context = (text: string) => { const row = message('user', text); (row.payload as Record<string, unknown>).injected = true; return row }
    await write(context('harness note the parser keeps'), context('another injected block'), message('user', 'typed question'), message('assistant', 'answer'))
    const found = await records()
    expect(found.items.map(item => [item.n, item.human])).toEqual([[1, false], [2, false], [3, true], [4, false]])
  })

  it('marks the unfinished turn from the last person\'s message when the log ends in task_started', async () => {
    await mount({ pinnedReads: true })
    await write(event('task_started'), message('user', 'first question'), message('assistant', 'first answer'), event('task_complete'), event('task_started'), message('user', 'second question'), message('assistant', 'working'))
    expect((await records()).pendingFrom).toBe(3)
    expect(page(await run({ op: 'read', ref: LOCAL }, false)).records.map(item => item.state)).toEqual([undefined, undefined, 'running', 'running'])
  })

  it('finds no unfinished turn after task_complete or turn_aborted', async () => {
    await mount({ pinnedReads: true })
    await write(event('task_started'), message('user', 'q'), message('assistant', 'a'), event('task_complete'))
    expect((await records()).pendingFrom).toBeUndefined()
    await write(event('task_started'), message('user', 'q'), event('turn_aborted'))
    expect((await records()).pendingFrom).toBeUndefined()
  })

  it('probe changes with the file and not otherwise, and the switch still applies', async () => {
    await mount({ pinnedReads: true })
    const plugin = ctx.references.plugin('local')!
    const one = await plugin.probe!(id)
    expect(await plugin.probe!(id)).toBe(one)
    await writeFile(locator.path, lines(head, message('user', 'first question'), message('assistant', 'longer answer than before')))
    expect(await plugin.probe!(id)).not.toBe(one)
    ctx.get('referenceLocalAgents')!.preferences.get().enabledAgents.length = 0
    await expect(plugin.probe!(id)).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
  })
})
