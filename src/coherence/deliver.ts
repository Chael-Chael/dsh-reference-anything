/**
 * Getting a change to the reader: the early push at the next pre-step, the
 * check just before the answer is handed over, and the correction at the start
 * of the next turn. Every message is `<reference-event>` blocks (see
 * `render.ts`); there is no system paragraph and no prose.
 *
 * - **Pre-step** (`notice`, `diff`, `diff+verify`): at most one push per step.
 *   Mid-turn only a person's new message (class 1) and a depended-on edit
 *   (class 2) go; at a turn start a closed turn's new conclusion (class 3) goes
 *   too, which is the correction for sources that changed after the last
 *   answer. New output while the source is still running (class 4) is a
 *   body-less `running` event, once per source per turn.
 * - **Turn stopping** (`verify`, `diff+verify`): when the model is about to
 *   finish, compare what the answer depends on with the sources now; steer the
 *   model back once per turn with `verify` events if something it depends on
 *   changed, or, when it declared nothing about a source whose content moved,
 *   with the same event (`cites: null`) so it can judge.
 *
 * Pushes are user messages whose `source` metadata (`form: 'coherence'`) the
 * ledger replays, so the reader's version advances to what was pushed.
 * Everything is read-only and every read rechecks switches, allowed
 * directories and the reader's grant. Nothing here scores or matches words.
 *
 * @module dsh-reference-anything/coherence/deliver
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type ReferenceRuntime from '../index.ts'
import { normalize, textFingerprint } from './address.ts'
import type { CoherenceConfig } from './config.ts'
import { rebuildLedger, sameCid, sourceKey, type BasisTold, type Ledger, type LedgerMessage, type SourceLedger } from './ledger.ts'
import { atBoundary, classify, type Classified } from './relevance.ts'
import { tagRecords } from './provenance.ts'
import { basisFields, deltaFields, diffLine, diffNext, eventBlock, eventHeader, renderRecordDiff, utf8Bytes, PUSH_CAP_BYTES, type NextCall, type RecordDelta } from './render.ts'
import { ledgerMessages } from './state.ts'
import { createWatcher, type Observation, type Watcher } from './watch.ts'

/** Most bytes of one person's message, of a summary, and of an assistant tail a push shows. */
export const QUOTE_BYTES = 600
/** Most of a person's new messages one source's push shows; the newest are kept. */
export const MAX_HUMAN_RECORDS = 5

type Mode = Required<CoherenceConfig>['mode']

// ---------------------------------------------------------------------------
// Text pieces.

/** Source metadata as safe prose: one line, no markup, bounded. */
export function plainLabel(label: string | undefined): string {
  const cleaned = Array.from(normalize((label ?? '').replace(/[\p{Cc}\p{Cf}<>`{}[\]]/gu, ' ')))
  return cleaned.length > 40 ? `${cleaned.slice(0, 39).join('')}…` : cleaned.join('')
}

/** The first `maxBytes` bytes of `text` on a character boundary, and how many characters that is. */
export function headOf(text: string, maxBytes: number): { text: string; chars: number; clipped: boolean } {
  const chars = Array.from(text)
  let bytes = 0, count = 0
  for (const char of chars) {
    bytes += utf8Bytes(char)
    if (bytes > maxBytes) break
    count++
  }
  return { text: chars.slice(0, count).join(''), chars: count, clipped: count < chars.length }
}

/** The last `maxBytes` bytes of `text` on a character boundary, with `…` in front when cut. */
export function tailOf(text: string, maxBytes: number): string {
  const chars = Array.from(text)
  let bytes = 0, count = 0
  for (let index = chars.length - 1; index >= 0; index--) {
    bytes += utf8Bytes(chars[index]!)
    if (bytes > maxBytes) break
    count++
  }
  return count < chars.length ? `…${chars.slice(chars.length - count).join('')}` : text
}

// ---------------------------------------------------------------------------
// One source's part of a push.

/** What was shown of a source and the metadata the ledger replays. */
interface Part {
  readonly text: string
  /** Absent on a part that is no read of the source (a `running` event). */
  readonly meta?: Record<string, unknown>
}

const readNext = (cid: string, role: 'user' | 'assistant'): NextCall => ({ op: 'read', ref: cid, role })

/** The `running` event of a source whose newest turn is still producing records the reader has not been told of. */
function runningPart(change: Classified): Part {
  const { entry, report } = change
  const added = report.records.items.filter(record => record.n > entry.tail).length
  return { text: eventBlock({ type: 'running', ref: report.cid, version: report.toVersion, added_count: added }) }
}

/** What the verify check adds to an event's header. */
interface VerifyFields { readonly cites: readonly string[] | null; readonly stale: readonly string[] }

/** The records of `entry` the reader cited, as `cid#n`; null when it cited none. */
function citesOf(ledger: Ledger, entry: SourceLedger): string[] | null {
  const cited = ledger.citations.filter(citation => sameCid(citation.cid, entry.cid))
  if (!cited.length) return null
  return [...new Set(cited.map(citation => citation.n))].sort((a, b) => a - b).map(n => `${entry.cid}#${n}`)
}

/** Render one source's change as an event; `notice` is the header alone. */
function renderPart(change: Classified, pick: { human: boolean; edits: readonly RecordDelta[]; conclusion: boolean }, mode: Mode,
  options: { tagged?: boolean; type: 'update' | 'verify'; fork?: boolean; verify?: VerifyFields }): Part {
  const { entry, report, human } = change
  const { cid, fromVersion, toVersion } = report
  const shownHuman = pick.human ? human.slice(-MAX_HUMAN_RECORDS) : []
  const label = entry.label ?? report.title
  const context = { cid, fromVersion, toVersion }
  const notice = mode === 'notice'
  const items: Array<{ n: number; fp: string; start?: number; end?: number }> = []
  const ns: number[] = []
  const hunks: string[] = []
  const added: RecordDelta[] = []
  const fields = (extra: Partial<Parameters<typeof eventHeader>[0]>) => eventHeader({ type: options.type, cid, from: fromVersion, to: toVersion, complete: true,
    ...(options.fork ? { fork: true } : {}), ...(options.verify ?? {}), ...extra })
  let next: NextCall | undefined
  let complete = !notice

  // An edit diff that does not fit the cap is replaced by one `diff` call.
  const overflow = !notice && pick.edits.length > 0 && utf8Bytes(eventBlock(fields(deltaFields(pick.edits)), renderDiffBody(pick.edits, context))) > PUSH_CAP_BYTES
  if (pick.edits.length) {
    next = diffNext(cid, fromVersion, toVersion)
    if (overflow) complete = false
    else if (!notice) {
      for (const delta of pick.edits) hunks.push(renderRecordDiff(delta))
      for (const delta of pick.edits) {
        ns.push(delta.n)
        const stale = report.stale[report.deltas.indexOf(delta)]
        if (delta.kind === 'changed' && delta.after !== undefined) {
          items.push({ n: delta.n, fp: textFingerprint(delta.after), ...(stale?.range ? { start: stale.range.start, end: stale.range.end } : {}) })
        }
      }
    }
  }
  if (shownHuman.length) {
    if (!next) next = readNext(cid, 'user')
    if (human.length > shownHuman.length) complete = false
    for (const record of shownHuman) {
      const head = headOf(record.text, QUOTE_BYTES)
      const clipped = head.clipped ? { shown_bytes: utf8Bytes(head.text), total_bytes: utf8Bytes(record.text) } : undefined
      if (clipped) complete = false
      const delta: RecordDelta = { n: record.n, role: 'user', kind: 'added', after: notice ? undefined : head.text, toVersion, ...(clipped ? { clipped } : {}) }
      added.push(delta)
      if (!notice) {
        hunks.push(renderRecordDiff(delta))
        ns.push(record.n)
        items.push({ n: record.n, fp: textFingerprint(head.text), ...(head.clipped ? { start: 0, end: head.chars } : {}) })
      }
    }
  }
  let concluded = false
  if (pick.conclusion && change.conclusion) {
    const { summary, lastAssistant } = change.conclusion
    if (summary?.newer) {
      if (!next) next = readNext(cid, 'assistant')
      added.push({ n: summary.n, role: 'summary', kind: 'added', toVersion })
      if (!notice) { hunks.push(`@@ summary @@\n+${escapeLine(headOf(summary.text, QUOTE_BYTES).text)}`); concluded = true }
    } else if (lastAssistant) {
      if (!next) next = readNext(cid, 'assistant')
      added.push({ n: lastAssistant.n, role: 'assistant', kind: 'added', toVersion })
      if (!notice) { hunks.push(`@@ +#${lastAssistant.n} assistant tail @@\n+${escapeLine(tailOf(normalize(lastAssistant.text), QUOTE_BYTES))}`); concluded = true }
    }
  }
  // What a person added to an object behind a record, for a reader who may read that object: shown like a direct push's words.
  const behind = pick.edits.filter(delta => delta.kind === 'basis').flatMap(delta => delta.basis ?? [])
  let quoted = false
  if (!notice) {
    for (const change of behind) {
      const quotes = (change.quotes ?? []).slice(-MAX_HUMAN_RECORDS)
      if (!change.cid || !quotes.length) continue
      hunks.push(diffLine({ cid: change.cid, fromVersion: change.from, toVersion: change.to }))
      for (const quote of quotes) hunks.push(renderRecordDiff({ n: quote.n, role: quote.role ?? 'user', kind: 'added', after: headOf(quote.text, QUOTE_BYTES).text }))
      quoted = true
    }
  }
  const basis = basisFields(cid, pick.edits)
  const header = fields({ complete, ...deltaFields([...pick.edits, ...added]), ...basis, ...(report.rewritten || pick.edits.some(delta => delta.basis?.some(change => change.rewritten && change.cid !== undefined)) ? { rewritten: true } : {}), ...(next && !complete ? { next } : {}) })
  const body = hunks.length ? [diffLine(context), ...hunks].join('\n') : undefined
  const text = eventBlock(header, notice ? undefined : body)
  const shown = !notice && items.length + (concluded || quoted ? 1 : 0) > 0
  // The reader is now told where each object behind its records stands: the pin moves on and the same change is not told again.
  const told: BasisTold[] = behind.map(change => ({ source: change.source, id: change.id, n: change.to, ...(change.toFp ? { fp: change.toFp } : {}), rows: change.rows }))
  // Who said each record shown, for the log only.
  const provenance = options.tagged && ns.length ? tagRecords(entry, ns.map(n => ({ n, ...recordKind(change, pick, n) })), toVersion) : []
  return { text, meta: { cid, source: entry.source, id: entry.id, ...(label ? { label } : {}), fromVersion, toVersion, ns, versionFp: report.full.versionFp,
    shown, ...(items.length ? { items } : {}), ...(provenance.length ? { provenance } : {}), ...(told.length ? { basis: told } : {}), pin: { n: report.toVersion, fp: report.full.versionFp }, full: report.full } }
}

/** The diff text a set of edits makes, to measure it against the cap. */
function renderDiffBody(edits: readonly RecordDelta[], context: { cid: string; fromVersion: number; toVersion: number }): string {
  return [diffLine(context), ...edits.map(delta => renderRecordDiff(delta))].join('\n')
}

function escapeLine(text: string): string { return normalize(text) }

/** Role and `human` flag of a record a push showed: a person's message, or an edited record as the source holds it now. */
function recordKind(change: Classified, pick: { human: boolean }, n: number): { role?: string; human?: boolean } {
  if (pick.human && change.human.some(record => record.n === n)) return { role: 'user', human: true }
  const now = change.report.current.get(n)
  return { ...(now?.role ? { role: now.role } : {}), ...(now?.human !== undefined ? { human: now.human } : {}) }
}

/** One push message from several sources' parts. */
export function pushMessage(parts: readonly Part[], options: { via: 'pre-step' | 'verify' }): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text: parts.map(part => part.text).join('\n') }],
    source: { kind: 'reference-anything', form: 'coherence', version: 1, via: options.via, references: parts.flatMap(part => part.meta ? [part.meta] : []) } as never,
  })
}

// ---------------------------------------------------------------------------
// Choosing what to say.

/** Versions of sources already pointed at (a push that showed nothing), so the same pointer is not sent twice. */
function pointedAt(ledger: Ledger): Set<string> {
  const seen = new Set<string>()
  for (const push of ledger.pushes) for (const reference of push.meta.references ?? []) {
    if (reference.source && reference.id && reference.versionFp) seen.add(JSON.stringify([reference.source, reference.id, reference.versionFp]))
  }
  return seen
}

/** What an early push says about a source, or undefined for nothing. */
function earlyPick(change: Classified, turnStart: boolean, relevance: Required<CoherenceConfig>['relevance']): { human: boolean; edits: readonly RecordDelta[]; conclusion: boolean } | undefined {
  const human = change.human.length > 0
  // A person's new words behind a record the reader read count like a person's words in the source itself: always early,
  // cited or not, whatever the carrier's turn is doing. A basis change that is only an edit follows the cited rule.
  const upstream = change.edited.filter(delta => delta.kind === 'basis' && !change.depended.includes(delta) && delta.basis?.some(behind => behind.added.length > 0))
  const edits = [...!change.inProgress ? change.depended : [], ...upstream]
  // A closed turn's new conclusion is delivered where the reader is between turns; it concerns a reader that depends on the source.
  const conclusion = turnStart && !!change.conclusion && (relevance === 'read-set' || change.declared) && !change.inProgress
  return human || edits.length || conclusion ? { human, edits, conclusion } : undefined
}

/** Combined messages the reader would be shown next: its log, then the batch the loop is about to append. */
function combined(agent: Agent, pending: readonly UserMessage[]): LedgerMessage[] {
  return [...ledgerMessages(agent.session as never), ...pending as unknown as LedgerMessage[]]
}

// ---------------------------------------------------------------------------
// Wiring.

/** Per-agent bookkeeping that is not part of the log: sources whose running output was announced this turn, the verify steer count of a turn. */
interface AgentState {
  readonly announced: Set<string>
  turn: number
  steered: number
}

/**
 * Grants live in memory, and a resumed session (a new process) has lost them: its user messages were rewritten from `@` mentions into
 * plain text. The recall message this plugin logged for each `@` records what the user named, so the same grant is made again from it.
 * Only messages in the session's own log count.
 */
export function restoreGrantsFrom(references: Pick<ReferenceRuntime, 'plugin' | 'grantPlugin'>, session: string, messages: readonly LedgerMessage[]): void {
  for (const message of messages) {
    const source = message.source as { kind?: unknown; form?: unknown; references?: unknown } | undefined
    if (message.role !== 'user' || source?.kind !== 'reference-anything' || source.form !== 'recall' || !Array.isArray(source.references)) continue
    for (const reference of source.references as Array<{ source?: unknown; id?: unknown }>) {
      if (typeof reference?.source === 'string' && typeof reference.id === 'string' && references.plugin(reference.source)) references.grantPlugin(session, reference.source, reference.id)
    }
  }
}

/**
 * Register the delivery hooks on `ctx`. With `coherence.mode: 'off'` only the grant recovery below is registered.
 *
 * Grant recovery runs at the start of every step in every mode: a resumed session (a new process) has lost its in-memory
 * grants, and the model's own `reference` calls come before any check of ours, so without it every call is UNAUTHORIZED.
 * It re-makes only grants the user's `@` once earned (the plugin's own recall message in this session's log), and every read
 * still rechecks the source's switch and allowed directories.
 */
export function applyDelivery(ctx: Context, watcher: Watcher = createWatcher()): { watcher: Watcher } {
  const config = ctx.references.coherence
  const mode = config.mode
  ctx.on('agent/pre-step', async ({ agent }, next): Promise<PreStepDecision> => {
    try { if (typeof agent.session?.deriveMessages === 'function') restoreGrantsFrom(ctx.references, String(agent.session.id), ledgerMessages(agent.session as never)) } catch { /* the step goes on without */ }
    return next()
  }, { prepend: true })
  if (mode === 'off' || mode === 'legacy') return { watcher }
  const early = mode === 'notice' || mode === 'diff' || mode === 'diff+verify'
  const verify = mode === 'verify' || mode === 'diff+verify'
  const states = new WeakMap<Agent, AgentState>()
  const stateOf = (agent: Agent): AgentState => {
    let state = states.get(agent)
    if (!state) { state = { announced: new Set(), turn: 0, steered: 0 }; states.set(agent, state) }
    return state
  }

  const restoreGrants = (agent: Agent, messages: readonly LedgerMessage[]) => restoreGrantsFrom(ctx.references, String(agent.session.id), messages)

  /** Compare the reader's sources with what it read; swallow failures other than the turn's own cancellation. */
  const observe = async (agent: Agent, messages: readonly LedgerMessage[], ledger: Ledger, signal: AbortSignal, probeOnly: boolean): Promise<Observation[]> => {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
    const cwd = agent.session.header?.cwd ?? process.cwd()
    restoreGrants(agent, messages)
    const view: Pick<typeof ctx.references, 'plugin' | 'assertPluginGranted'> = probeOnly
      ? { plugin: source => { const plugin = ctx.references.plugin(source); return plugin?.probe ? plugin : undefined }, assertPluginGranted: (...args) => ctx.references.assertPluginGranted(...args) }
      : ctx.references
    try { return await watcher.observe(view, agent.session as never, ledger, messages, limit, cwd, { provenance: config.provenance }) } catch (error) {
      signal.throwIfAborted()
      ctx.logger.debug?.('coherence watch skipped: %s', (error as Error).message)
      return []
    }
  }

  if (early) {
    ctx.on('agent/pre-step', async ({ agent, step, signal }, next): Promise<PreStepDecision> => {
      const decision = await next()
      if (decision.kind === 'reject' || typeof agent.session?.deriveMessages !== 'function') return decision
      try {
        const messages = combined(agent, decision.messages)
        const ledger = rebuildLedger(messages)
        if (!ledger.sources.length) return decision
        const state = stateOf(agent)
        // Sources with no cheap probe are only looked at where a turn starts; mid-turn steps stay cheap.
        const observed = await observe(agent, messages, ledger, signal, step > 1)
        const pointed = pointedAt(ledger)
        const parts: Part[] = []
        if (step === 1) state.announced.clear()
        const running: Part[] = []
        for (const observation of observed) {
          const change = classify(ledger, observation.entry, observation.report, config.relevance)
          const key = sourceKey(observation.entry.source, observation.entry.id)
          if (change.output && !state.announced.has(key)) { state.announced.add(key); running.push(runningPart(change)) }
          const pick = earlyPick(change, step === 1, config.relevance)
          if (!pick) continue
          if (!pick.human && !pick.conclusion && !pick.edits.some(delta => delta.kind === 'basis') && pointed.has(JSON.stringify([observation.entry.source, observation.entry.id, observation.report.full.versionFp]))) continue
          parts.push(renderPart(change, pick, mode, { tagged: config.provenance, type: 'update', fork: config.fork === 'reader' }))
        }
        parts.push(...running)
        if (!parts.length) return decision
        return { ...decision, messages: [pushMessage(parts, { via: 'pre-step' }), ...decision.messages] }
      } catch (error) {
        signal.throwIfAborted()
        ctx.logger.warn('coherence push skipped: %s', (error as Error).message)
        return decision
      }
    }, { prepend: true })
  }

  if (verify) {
    ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
      const state = stateOf(agent)
      if (state.turn !== turn) { state.turn = turn; state.steered = 0 }
      if (state.steered >= 1 || typeof agent.session?.deriveMessages !== 'function') return
      try {
        const messages = combined(agent, [])
        const ledger = rebuildLedger(messages)
        if (!ledger.sources.length) return
        const observed = await observe(agent, messages, ledger, signal, false)
        const pointed = pointedAt(ledger)
        const parts: Part[] = []
        for (const observation of observed) {
          const change = classify(ledger, observation.entry, observation.report, config.relevance)
          const kind = atBoundary(change, config.relevance)
          if (!kind) continue
          if (!change.human.length && !change.edited.some(delta => delta.kind === 'basis') && pointed.has(JSON.stringify([observation.entry.source, observation.entry.id, observation.report.full.versionFp]))) continue
          parts.push(renderPart(change, { human: change.human.length > 0,
            edits: change.inProgress ? [] : kind === 'depended' ? change.depended : change.edited,
            conclusion: false }, 'diff', { tagged: config.provenance, type: 'verify', fork: config.fork === 'reader',
            verify: { cites: citesOf(ledger, observation.entry), stale: change.depended.map(delta => `${observation.entry.cid}#${delta.n}`) } }))
        }
        if (!parts.length) return
        state.steered++
        agent.steer(pushMessage(parts, { via: 'verify' }))
      } catch (error) {
        signal.throwIfAborted()
        ctx.logger.warn('coherence verify skipped: %s', (error as Error).message)
      }
    })
  }
  return { watcher }
}

