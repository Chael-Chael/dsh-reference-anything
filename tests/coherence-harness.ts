/**
 * A small stand-in for the agent loop, for the coherence delivery tests: a
 * reader session whose log grows by what each pre-step returns, a source whose
 * records the test edits, and the two hooks (`agent/pre-step`,
 * `agent/turn-stopping`) driven the way the loop drives them.
 */
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import ReferenceRuntime from '../src/index.ts'
import * as mention from '../src/reference-prestep.ts'
import { defineReferenceSource, referenceError, type ReferenceDocItem } from '../src/reference-source.ts'
import { formatReferenceMention } from '../src/uri.ts'
import type { CoherenceConfig } from '../src/coherence/config.ts'

export const READER = 'reader'

/** The source the tests edit. */
export interface Store {
  records: ReferenceDocItem[]
  pendingFrom?: number
  off: boolean
  /** Token `probe` returns; the source bumps it with every edit unless a test freezes it. */
  probe: number
  loads: number
  probes: number
}

export const user = (text: string): UserMessage => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
export const textOf = (message: { content: ReadonlyArray<{ type: string; text?: string }> } | undefined): string =>
  message?.content.flatMap(block => block.type === 'text' ? [block.text ?? ''] : []).join('') ?? ''

export const person = (text: string): ReferenceDocItem => ({ role: 'user', text, human: true })
export const model = (text: string): ReferenceDocItem => ({ role: 'assistant', text })

export interface Harness {
  ctx: Context
  store: Store
  agent: Agent
  /** Messages in the reader's log, as the loop would have appended them. */
  log: Array<Record<string, unknown>>
  steers: UserMessage[]
  /** Run one pre-step with these claimed messages and append the result to the log. */
  step(claimed?: UserMessage[], position?: { turn?: number; step?: number }): Promise<UserMessage[]>
  /** The reader says something. */
  say(text: string): void
  /** The loop is about to close this turn. Returns the steers it issued. */
  stop(turn?: number): Promise<UserMessage[]>
  /** The system paragraph as this reader would see it. */
  system(): Promise<string>
  /** Edit the source; the probe changes with it. */
  edit(records: ReferenceDocItem[], pendingFrom?: number): void
  mention(question: string): UserMessage
}

let counter = 0

/** A source other than the editable one: how to register it and what the reader @-mentions. */
export interface CustomSource {
  register(ctx: Context): void | Promise<void>
  ref: { source: string; id: string }
}

export async function harness(coherence: CoherenceConfig, records: ReferenceDocItem[], options: { probe?: boolean; source?: CustomSource } = {}): Promise<Harness> {
  const ctx = new Context()
  const store: Store = { records, off: false, probe: 1, loads: 0, probes: 0 }
  await ctx.plugin(ReferenceRuntime, { coherence })
  await ctx.plugin(SystemPrompt, {})
  ctx.provide('llm', { resolveModelInfo: async () => ({ context: { contextWindow: 100000 } }) } as never)
  if (options.source) await options.source.register(ctx)
  else ctx.references.registerPlugin(defineReferenceSource({
    source: 'notes',
    async check() { if (store.off) throw referenceError('SOURCE_DISABLED', 'notes is switched off.') },
    async load() {
      if (store.off) throw referenceError('SOURCE_DISABLED', 'notes is switched off.')
      store.loads++
      return { title: '预算讨论', content: store.records, ...(store.pendingFrom ? { pendingFrom: store.pendingFrom } : {}) }
    },
    ...(options.probe === false ? {} : { async probe() { store.probes++; return String(store.probe) } }),
  }))
  await ctx.plugin(mention, {})
  const ref = options.source?.ref ?? { source: 'notes', id: 'doc' }
  ctx.references.grantPlugin(READER, ref.source, ref.id)
  const log: Array<Record<string, unknown>> = []
  const steers: UserMessage[] = []
  const agent = {
    id: `agent-${++counter}`, options: { provider: 'test', model: 'test' },
    steer: (message: UserMessage) => { steers.push(message) },
    session: { id: READER, header: { id: READER, cwd: process.cwd() }, deriveMessages: () => log, snapshotEvents: () => [], requestHeader: () => undefined },
  } as unknown as Agent
  let turn = 0, stepNo = 0
  const signal = new AbortController().signal
  const api: Harness = {
    ctx, store, agent, log, steers,
    async step(claimed = [], position = {}) {
      if (position.turn === undefined && claimed.length) { turn++; stepNo = 0 } else if (position.turn !== undefined) { turn = position.turn }
      stepNo = position.step ?? stepNo + 1
      const decision = await ctx.waterfall('agent/pre-step', { agent, messages: claimed, turn, step: stepNo, signal },
        () => Promise.resolve({ kind: 'enter', messages: claimed } as PreStepDecision))
      const messages = (decision as Extract<PreStepDecision, { kind: 'enter' }>).messages
      log.push(...(messages as unknown as Array<Record<string, unknown>>))
      return messages
    },
    say(text) { log.push({ id: `a${log.length}`, role: 'assistant', content: [{ type: 'text', text }] }) },
    async stop(at = turn) {
      const before = steers.length
      await ctx.serial('agent/turn-stopping', { agent, turn: at, signal })
      return steers.slice(before)
    },
    async system() {
      const assembly = await ctx.systemPrompt.assemble({ agent, scope: agent } as never)
      return assembly.sections.filter(section => section.name === 'reference-anything:coherence').map(section => section.text).join('\n')
    },
    edit(next, pendingFrom) { store.records = next; store.pendingFrom = pendingFrom; store.probe++ },
    mention: question => user(`${formatReferenceMention(ref, '预算讨论')} ${question}`),
  }
  return api
}
