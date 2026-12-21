/**
 * The I/O side of coherence: reading a reader's ledger out of its session,
 * getting the whole current source through a plugin, and comparing the two.
 * Nothing here stores authority; every call recomputes from the log and from
 * the source, and every source read goes through the plugin's own checks.
 *
 * Batch 3's watcher reuses {@link reportOf} and {@link referenceMeta}.
 *
 * @module dsh-reference-anything/coherence/state
 */

import { EXCERPT_CONTEXT, referenceError, type ObjectPin, tokenPosition, type ReferenceCall, type ReferenceRecords, type ReferenceSourcePlugin, type ReferenceTextItem } from '../reference-source.ts'
import { prefixFp, textFingerprint, versionOf } from './address.ts'
import { cidOf, parseRef } from './cid.ts'
import { carryMessage, readCarry } from './carry.ts'
import { deltaFields, diffNext, eventHeader, eventLines, frameText, renderDiff, utf8Bytes } from './render.ts'
import { cidsFor, findSource, latestReads, matchesCid, rebuildLedger, type BasisTold, type FullObservation, type Ledger,
  type LedgerMessage, type ReadMetaReference, type ReadRecord, type SourceLedger } from './ledger.ts'
import type { BasisChange, RecordDelta } from './render.ts'

/** The least of a session these helpers use. */
export interface SessionLike {
  deriveMessages(): readonly unknown[]
  snapshotEvents?(): ReadonlyArray<{ readonly type: string; readonly data?: unknown }>
}

/**
 * The session's model messages, each tool result joined with the `meta` its tool attached.
 *
 * Once a compaction has replaced part of the log, `deriveMessages()` no longer
 * holds what the reader read before it. The ledger must not forget that, so
 * from the first compaction on the messages are taken from the whole event log
 * (shadowed ones included), with each compaction's carry (see `carry.ts`) as a
 * `rebase` message where its summary event sits: the reader's reads, versions,
 * cids and citations all carry on.
 */
export function ledgerMessages(session: SessionLike | undefined): LedgerMessage[] {
  if (!session) return []
  try {
    const events = session.snapshotEvents?.() ?? []
    if (events.some(event => event.type === 'compaction/summary')) return logMessages(events)
    const derived = session.deriveMessages() as LedgerMessage[]
    const metas = new Map<string, unknown>()
    for (const event of events) {
      const data = event.data as { message?: { id?: unknown }; meta?: unknown } | undefined
      if (event.type === 'tool/result' && data?.meta !== undefined && typeof data.message?.id === 'string') metas.set(data.message.id, data.meta)
    }
    if (!metas.size) return derived
    return derived.map(message => {
      const id = (message as { id?: unknown }).id
      return typeof id === 'string' && metas.has(id) ? { ...message, meta: metas.get(id) } : message
    })
  } catch { return [] }
}

/** Every message the log ever held, oldest first, with compaction carries in place. */
function logMessages(events: ReadonlyArray<{ readonly type: string; readonly data?: unknown }>): LedgerMessage[] {
  const out: LedgerMessage[] = []
  for (const event of events) {
    const data = event.data as Record<string, unknown> | undefined
    if (!isRecord(data)) continue
    if (event.type === 'user/message') out.push(data as unknown as LedgerMessage)
    else if (event.type === 'assistant/message' && isRecord(data.message)) out.push(data.message as unknown as LedgerMessage)
    else if (event.type === 'tool/result' && isRecord(data.message)) out.push(data.meta === undefined ? data.message as unknown as LedgerMessage : { ...data.message, meta: data.meta } as unknown as LedgerMessage)
    else if (event.type === 'compaction/summary') {
      const carry = readCarry(data.rawOutput)
      if (carry) out.push(carryMessage(carry) as LedgerMessage)
    }
  }
  return out
}

/** The reader's ledger, replayed from its log; empty when the log is unavailable. */
export function sessionLedger(session: SessionLike | undefined): Ledger {
  return rebuildLedger(ledgerMessages(session))
}

// ---------------------------------------------------------------------------
// The whole current source.

const REVISION_RETRIES = 2

/** Every record of an object, through the plugin's own path: its `records`, else paging through `read`. */
export async function everyRecord(plugin: ReferenceSourcePlugin, id: string, call: ReferenceCall): Promise<ReferenceRecords> {
  call.signal.throwIfAborted()
  await plugin.check?.(id, call.signal)
  if (plugin.records) return plugin.records(id, call)
  for (let attempt = 0; ; attempt++) {
    const items = new Map<number, { n: number; role?: ReferenceRecords['items'][number]['role']; text: string }>()
    let title = '', next: string | undefined
    try {
      for (let guard = 0; guard < 100_000; guard++) {
        call.signal.throwIfAborted()
        const page = await plugin.read(id, { limit: 100, ...(next === undefined ? {} : { next }) }, call)
        if (page.as !== 'text') throw referenceError('UNSUPPORTED_OP', 'This object has no text records.')
        title = page.title
        for (const item of page.content) {
          const known = items.get(item.n)
          items.set(item.n, { n: item.n, ...(item.role ? { role: item.role } : {}), text: (known?.text ?? '') + item.text })
        }
        if (page.next === null) return { title, items: [...items.values()].sort((a, b) => a.n - b.n) }
        next = page.next
      }
      throw referenceError('SOURCE_UNAVAILABLE', 'The object did not end.')
    } catch (error) {
      // The object moved while it was being read: start over a few times.
      if ((error as { code?: string }).code !== 'REVISION_CHANGED' || attempt >= REVISION_RETRIES) throw error
      next = undefined
    }
  }
}

/** Fingerprints computed once per loaded records object, so a watcher that reuses cached records does not hash them again. */
const fingerprinted = new WeakMap<ReferenceRecords, { items: Array<{ n: number; fp: string }>; versionFp: string }>()

/**
 * What the watcher found out about the records a carrier's records rest on (see `watch.ts`): for each record number, the
 * objects behind it that moved on in a way that matters.
 */
export interface BasisView {
  readonly changed: ReadonlyMap<number, ReadonlyArray<BasisChange>>
}

/** The fingerprints of every record, and of the fragments the reader holds, as the source is now. */
export function fullObservation(records: ReferenceRecords, held: readonly ReadRecord[] = []): FullObservation {
  let whole = fingerprinted.get(records)
  if (!whole) {
    const items = records.items.map(item => ({ n: item.n, fp: textFingerprint(item.text) }))
    whole = { items, versionFp: versionOf(items) }
    fingerprinted.set(records, whole)
  }
  const { items } = whole
  const text = held.some(read => read.range) ? new Map(records.items.map(item => [item.n, item.text])) : undefined
  const fragments = held.flatMap(read => {
    const record = text?.get(read.n)
    return read.range && record !== undefined ? [{ n: read.n, start: read.range.start, end: read.range.end, fp: textFingerprint(slice(record, read.range)) }] : []
  })
  return { versionFp: whole.versionFp, items, ...(fragments.length ? { fragments } : {}) }
}

function slice(text: string, range: { readonly start: number; readonly end: number }): string {
  return Array.from(text).slice(range.start, range.end).join('')
}

// ---------------------------------------------------------------------------
// What the reader saw, as text: recovered from the log, not stored twice.

const FRAME = /<references(?: trust="untrusted")?>\n([\s\S]*)\n<\/references>/u
/** A record as the reader saw it. */
export interface Seen { readonly text: string; readonly role?: string }
const parsed = new WeakMap<object, Map<string, Seen>>()

const textKey = (source: string, id: string, n: number, start: number): string => JSON.stringify([source, id, n, start])

function textOfBlocks(message: LedgerMessage): string {
  return (message.content ?? []).flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n')
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null }

/**
 * The record texts a message showed the reader, keyed by (source, id, n, start).
 * Read from the JSON the model saw: `content` of a preview or read, and for a
 * search the excerpts in order, matched to the metadata's items.
 */
function textsOf(message: LedgerMessage): Map<string, Seen> {
  const known = parsed.get(message)
  if (known) return known
  const found = new Map<string, Seen>()
  parsed.set(message, found)
  const match = FRAME.exec(textOfBlocks(message))
  if (!match) return found
  let body: unknown
  try { body = JSON.parse(match[1]!) } catch { return found }
  if (!isRecord(body)) return found
  // The flat protocol names an object by its cid: `{ref, records:[{n, role, text}]}`.
  if (typeof body.ref === 'string' && Array.isArray(body.records)) {
    const cid = parseRef(body.ref)?.cid
    if (cid) for (const item of body.records) {
      if (isRecord(item) && Number.isSafeInteger(item.n) && typeof item.text === 'string') {
        found.set(textKey('cid', cid, item.n as number, typeof item.offset === 'number' ? item.offset : 0), { text: item.text, ...(typeof item.role === 'string' ? { role: item.role } : {}) })
      }
    }
  }
  // The non-legacy pre-step block: `{refs:[{ref, records:[…]}]}`.
  if (Array.isArray(body.refs)) for (const row of body.refs) {
    const cid = isRecord(row) && typeof row.ref === 'string' ? parseRef(row.ref)?.cid : undefined
    if (cid && Array.isArray(row.records)) for (const item of row.records) {
      if (isRecord(item) && Number.isSafeInteger(item.n) && typeof item.text === 'string') {
        found.set(textKey('cid', cid, item.n as number, typeof item.offset === 'number' ? item.offset : 0), { text: item.text, ...(typeof item.role === 'string' ? { role: item.role } : {}) })
      }
    }
  }
  const references = Array.isArray(body.references) ? body.references : [body]
  for (const entry of references) {
    if (!isRecord(entry) || typeof entry.source !== 'string' || typeof entry.id !== 'string' || !Array.isArray(entry.content)) continue
    for (const item of entry.content) {
      if (isRecord(item) && Number.isSafeInteger(item.n) && typeof item.text === 'string') {
        found.set(textKey(entry.source, entry.id, item.n as number, typeof item.offset === 'number' ? item.offset : 0),
          { text: item.text, ...(typeof item.role === 'string' ? { role: item.role } : {}) })
      }
    }
  }
  if (Array.isArray(body.hits)) {
    const meta = isRecord(message.meta) && isRecord(message.meta.source) && Array.isArray(message.meta.source.references) ? message.meta.source.references : []
    for (const reference of meta) {
      if (!isRecord(reference) || typeof reference.source !== 'string' || typeof reference.id !== 'string' || !Array.isArray(reference.items)) continue
      const hits = body.hits.filter((hit): hit is Record<string, unknown> => isRecord(hit) && typeof hit.excerpt === 'string'
        && ((hit.source === reference.source && hit.id === reference.id) || (typeof hit.ref === 'string' && matchesCid(parseRef(hit.ref)?.cid ?? '', reference as { source: string; id: string }))))
      if (hits.length !== reference.items.length) continue
      reference.items.forEach((item, index) => {
        if (isRecord(item) && Number.isSafeInteger(item.n)) found.set(textKey(reference.source as string, reference.id as string, item.n as number, typeof item.start === 'number' ? item.start : 0), { text: hits[index]!.excerpt as string })
      })
    }
  }
  return found
}

/** What the reader saw of one record, or undefined when the log no longer holds it (e.g. compacted away). */
export function seenText(messages: readonly LedgerMessage[], entry: SourceLedger, read: ReadRecord): Seen | undefined {
  const message = messages[read.seq]
  if (!message) return undefined
  const texts = textsOf(message), start = read.range?.start ?? 0
  return texts.get(textKey(entry.source, entry.id, read.n, start))
    ?? texts.get(textKey('cid', cidOf(entry.source, entry.id), read.n, start)) ?? texts.get(textKey('cid', cidOf(entry.source, entry.id, 10), read.n, start))
}

// ---------------------------------------------------------------------------
// Metadata for the log and the comparison for status and diff.

/** The observation a result writes into the log. `version` and cid are informational; replay recomputes them from `pin`. */
export function referenceMeta(ledger: Ledger, ref: { readonly source: string; readonly id: string; readonly label?: string },
  items: ReadonlyArray<{ readonly n: number; readonly fp: string; readonly start?: number; readonly end?: number }>,
  options: { readonly full?: FullObservation; readonly pinned?: boolean; readonly pin?: ObjectPin; readonly basis?: readonly BasisTold[] } = {}): ReadMetaReference {
  const cid = cidsFor(ledger, [ref])[0]!
  const pin = options.pin ?? (options.full ? { n: options.full.items.length, fp: options.full.versionFp } : undefined)
  const version = pin?.n
  return { source: ref.source, id: ref.id, ...(ref.label ? { label: ref.label } : {}), cid,
    ...(version !== undefined ? { version } : {}), ...(pin ? { pin } : {}), ...(options.basis?.length ? { basis: options.basis } : {}),
    ...(items.length ? { versionFp: versionOf(items), firstN: items[0]!.n, lastN: items[items.length - 1]!.n } : {}),
    items: items.map(item => ({ ...item })),
    ...(options.full ? { full: options.full } : {}), ...(options.pinned ? { pinned: true } : {}) }
}

/**
 * The fingerprinted items of a read page; a fragment carries its code-point
 * range. A record is a fragment when it starts past 0, or when it is the last
 * one and `next` continues inside it.
 */
export function readItems(content: readonly ReferenceTextItem[], next?: string | null): Array<{ n: number; fp: string; start?: number; end?: number }> {
  const position = tokenPosition(next)
  return content.map((item, index) => {
    const start = item.offset ?? 0
    const continued = index === content.length - 1 && position !== undefined && !position.search && position.index === item.n - 1 && position.offset > start
    return { n: item.n, fp: textFingerprint(item.text), ...(start > 0 || continued ? { start, end: start + Array.from(item.text).length } : {}) }
  })
}

/** The items a search inside an object showed: each excerpt with the record and range it came from. */
export function searchItems(hits: ReadonlyArray<{ readonly excerpt?: string; readonly args?: Readonly<Record<string, unknown>> }>): Array<{ n: number; fp: string; start: number; end: number }> {
  return hits.flatMap(hit => {
    const position = tokenPosition(typeof hit.args?.next === 'string' ? hit.args.next : undefined)
    if (!position || hit.excerpt === undefined) return []
    const start = Math.max(0, position.offset - EXCERPT_CONTEXT)
    return [{ n: position.index + 1, fp: textFingerprint(hit.excerpt), start, end: start + Array.from(hit.excerpt).length }]
  })
}

/** How one source stands against what the reader read. */
export interface SourceReport {
  readonly entry: SourceLedger
  readonly title: string
  readonly cid: string
  /** Newest version the reader read. */
  readonly fromVersion: number
  /** The source's record count now. */
  readonly toVersion: number
  /** Records the reader read that are now different or gone, in record order. */
  readonly deltas: readonly RecordDelta[]
  /** The reads those deltas replace, in the same order. */
  readonly stale: readonly ReadRecord[]
  /** How many records the reader read. */
  readonly held: number
  /** The latest turn is still running. */
  readonly inProgress: boolean
  readonly full: FullObservation
  /** Current text by record number, for callers that show more. */
  readonly current: ReadonlyMap<number, { readonly role?: string; readonly text: string; readonly human?: boolean }>
  /** The records as loaded, in order. */
  readonly records: ReferenceRecords
  /** The first records the reader's pin covers no longer hash to what they did: the source was rewritten, not just extended. */
  readonly rewritten: boolean
}

/**
 * Compare what the reader read of a source with the source now.
 * @param messages - the reader's messages as {@link ledgerMessages} gives them.
 * @throws a coded error when the reader never referenced the object or the source may no longer be read.
 */
export async function reportOf(ledger: Ledger, messages: readonly LedgerMessage[], plugin: ReferenceSourcePlugin, id: string, call: ReferenceCall,
  known?: ReferenceRecords, basis?: BasisView): Promise<SourceReport> {
  const entry = findSource(ledger, plugin.source, id)
  if (!entry) throw referenceError('NOT_FOUND', 'You have not read this object in this task, so there is nothing to compare; read it first.')
  // `known` lets a watcher that already holds the records (and rechecked access itself) skip the reload.
  const records = known ?? await everyRecord(plugin, id, call)
  const held = latestReads(entry)
  const full = fullObservation(records, held)
  const current = new Map(records.items.map(item => [item.n, { ...(item.role ? { role: item.role } : {}), text: item.text, ...(item.human !== undefined ? { human: item.human } : {}) }]))
  const deltas: RecordDelta[] = [], stale: ReadRecord[] = []
  for (const read of held) {
    const now = current.get(read.n)
    const after = now === undefined ? undefined : read.range ? slice(now.text, read.range) : now.text
    if (after !== undefined && textFingerprint(after) === read.fingerprint) {
      // The record is what the reader read; what it rests on may not be.
      const behind = read.range ? undefined : basis?.changed.get(read.n)
      if (behind?.length) { deltas.push({ n: read.n, ...(now?.role ? { role: now.role } : {}), kind: 'basis', basis: behind, fromVersion: read.version }); stale.push(read) }
      continue
    }
    const seen = seenText(messages, entry, read)
    const role = now?.role ?? seen?.role
    deltas.push({ n: read.n, ...(role ? { role } : {}), kind: after === undefined ? 'removed' : 'changed', before: seen?.text ?? null,
      ...(after !== undefined ? { after } : {}), fromVersion: read.version })
    stale.push(read)
  }
  const toVersion = records.items.length
  const fromVersion = Math.max(0, ...held.map(read => read.version)) || entry.pin?.n || toVersion
  const pin = entry.pin
  const rewritten = pin?.fp !== undefined && (toVersion < pin.n || prefixFp(full.items, pin.n) !== pin.fp)
  return { entry, title: records.title, cid: entry.cid, fromVersion, toVersion, deltas, stale, held: held.length,
    inProgress: records.pendingFrom !== undefined, full, current, records, rewritten }
}

// ---------------------------------------------------------------------------
// A direct `diff` request: paged, because the reader asked for it.

/** Records one diff page shows at most unless `limit` says otherwise. */
export const DIFF_PAGE_RECORDS = 10
const DIFF_MAX_LIMIT = 50
const LINE_CHARS = [4000, 2000, 1000, 500, 200, 100]

/** Record numbers from an integer, a list of integers or a string like "7, 9"; undefined when it is none of those. */
export function recordNumbers(value: unknown): number[] | undefined {
  const parts: unknown[] = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,，、]+/u).filter(Boolean).map(Number) : [value]
  if (!parts.length || !parts.every(part => Number.isSafeInteger(part) && (part as number) >= 1)) return undefined
  return [...new Set(parts as number[])].sort((a, b) => a - b)
}

/**
 * One page of a source's diff: the status line, then as many changed records
 * (old and new text) as fit `budget` and `limit`, then a copyable call for the
 * rest. The reader's next view of those records is the new text, so they come
 * back as `items`, which the log records as read.
 * @param args - `n` (record numbers), `limit`, `next` as the model gave them.
 */
export function diffPage(report: SourceReport, args: { readonly n?: unknown; readonly limit?: unknown; readonly next?: unknown },
  target: { readonly source: string; readonly id: string }, budget: number): { text: string; next: string | null; items: Array<{ n: number; fp: string; start?: number; end?: number }> } {
  let wanted = args.n === undefined ? undefined : recordNumbers(args.n)
  if (args.n !== undefined && !wanted) throw referenceError('INVALID_ARGS', 'n must be a record number or a list of them.')
  let limit = DIFF_PAGE_RECORDS
  if (args.limit !== undefined) {
    if (!Number.isSafeInteger(args.limit) || (args.limit as number) < 1 || (args.limit as number) > DIFF_MAX_LIMIT) throw referenceError('INVALID_ARGS', `limit must be an integer from 1 to ${DIFF_MAX_LIMIT}.`)
    limit = args.limit as number
  }
  let start = 0
  if (args.next !== undefined) {
    const token = typeof args.next === 'string' ? /^diff:([0-9a-f]+):(\d+):([\d,]*)$/u.exec(args.next) : null
    if (!token) throw referenceError('INVALID_ARGS', 'next is not a position this diff issued; copy it verbatim from the previous result.')
    if (token[1] !== report.full.versionFp) throw referenceError('REVISION_CHANGED', 'The source changed since this diff page; ask for the diff again without next.', 'restart')
    const kept = token[3] ? token[3].split(',').map(Number) : undefined
    if (wanted && kept && wanted.join() !== kept.join()) throw referenceError('INVALID_ARGS', 'n differs from the one this diff began with; omit it or repeat it unchanged.')
    wanted ??= kept
    start = Number(token[2])
  }
  const all = report.deltas.map((delta, index) => ({ delta, read: report.stale[index]! })).filter(row => !wanted || wanted.includes(row.delta.n))
  if (start > all.length) throw referenceError('INVALID_ARGS', 'next points past the end of this diff.')
  const context = { cid: report.cid, fromVersion: report.fromVersion, toVersion: report.toVersion }
  const tokenAt = (index: number) => `diff:${report.full.versionFp}:${index}:${(wanted ?? []).join(',')}`
  const compose = (count: number, maxChars: number | undefined) => {
    const shown = all.slice(start, start + count)
    const rest = all.length - start - count
    const next = rest > 0 ? { ...diffNext(report.cid, report.fromVersion, report.toVersion), cursor: tokenAt(start + count) } : undefined
    const header = eventLines(eventHeader({ type: 'update', cid: report.cid, from: report.fromVersion, to: report.toVersion, complete: rest <= 0, ...deltaFields(shown.map(row => row.delta)), ...(report.rewritten ? { rewritten: true } : {}),
      ...(next ? { next } : {}) }), shown.length ? renderDiff(shown.map(row => row.delta), context, maxChars === undefined ? {} : { maxChars }) : undefined)
    return { shown, text: header, next: rest > 0 ? tokenAt(start + count) : null }
  }
  const fits = (text: string) => utf8Bytes(frameText(text)) <= budget
  let chosen = compose(0, undefined)
  if (all.length > start) {
    chosen = undefined as never
    for (const maxChars of [undefined, ...LINE_CHARS]) {
      let count = 0, best: ReturnType<typeof compose> | undefined
      while (count < Math.min(limit, all.length - start)) {
        const attempt = compose(count + 1, maxChars)
        if (!fits(attempt.text)) break
        best = attempt; count++
      }
      if (best) { chosen = best; break }
    }
    if (!chosen) throw referenceError('BUDGET_EXCEEDED', 'One changed record cannot fit the output budget.')
  }
  const items = chosen.shown.flatMap(row => row.delta.kind === 'changed' && row.delta.after !== undefined
    ? [{ n: row.delta.n, fp: textFingerprint(row.delta.after), ...(row.read.range ? { start: row.read.range.start, end: row.read.range.end } : {}) }] : [])
  return { text: chosen.text, next: chosen.next, items }
}
