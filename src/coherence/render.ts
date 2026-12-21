/**
 * Rendering of coherence events, shared by the `reference` tool (status, diff)
 * and by pushes. Pure and deterministic: the same input gives the same bytes,
 * with no clock or randomness. Everything a model sees is data, in English.
 *
 * An event is `<reference-event>`, one JSON header line, then a unified diff:
 * `diff --reference <cid>@a <cid>@b` and per record a hunk header `@@ #n role @@`
 * (changed), `@@ +#n role @@` (added), `@@ -#n role @@` (removed) or `@@ #n role basis @@` (the record's own text is the same,
 * but a record it rests on changed; no +/- lines follow).
 *
 * Diffs are over normalized text (whitespace collapsed), so every record is one
 * line. Tokens are runs of letters or digits, single CJK characters, and single
 * punctuation marks; nothing here looks words up in a list or scores them.
 *
 * @module dsh-reference-anything/coherence/render
 */

import { REFERENCE_NOTICE } from '../reference-source.ts'
import { normalize } from './address.ts'

/** Most bytes a whole push may take before its diff is replaced by one `diff` call. */
export const PUSH_CAP_BYTES = 600
/** Words kept on each side of a changed span. */
export const CONTEXT_WORDS = 2

/**
 * An object behind a record the reader read (what the record embeds or draws on) that moved on while the record's own text did not:
 * its record count then and now, the person's new records in between, and the fingerprints of the records of it that were used.
 * `cid` is set only when the reader may read that object itself; without it nothing of the object is ever shown.
 */
export interface BasisChange {
  readonly source: string
  readonly id: string
  readonly from: number
  readonly to: number
  /** Hash over the first `to` records, for the log (never shown). */
  readonly toFp?: string
  /** A person's new records after `from`. */
  readonly added: ReadonlyArray<{ readonly n: number; readonly role?: string }>
  /** The first `from` records no longer hash to what they did. */
  readonly rewritten?: boolean
  /** Current fingerprints of the records of it that were used, for the log. */
  readonly rows: ReadonlyArray<{ readonly n: number; readonly fp: string }>
  readonly cid?: string
  /** What those new records say, when the reader may read the object. */
  readonly quotes?: ReadonlyArray<{ readonly n: number; readonly role?: string; readonly text: string }>
}

/** What happened to one record, with the texts on both sides. */
export interface RecordDelta {
  readonly n: number
  readonly role?: string
  readonly kind: 'changed' | 'added' | 'removed' | 'basis'
  /** `basis` only: the objects this record rests on that moved on. */
  readonly basis?: ReadonlyArray<BasisChange>
  /** Old text; `null` when the reader's log no longer holds it. */
  readonly before?: string | null
  readonly after?: string
  /** Version the old text was read in; the context's when absent. */
  readonly fromVersion?: number
  readonly toVersion?: number
  /** Set on an added record whose text was cut: bytes shown and bytes the record has. */
  readonly clipped?: { readonly shown_bytes: number; readonly total_bytes: number }
}

/** The numbers every header of one diff shares. */
export interface DiffContext {
  readonly cid: string
  readonly fromVersion: number
  readonly toVersion: number
}

/** Rendering limits. */
export interface DiffOptions {
  /** Longest text on one line, in characters; longer text is cut with a count. */
  readonly maxChars?: number
}

/** `<` becomes its JSON escape so source text cannot close the frame it sits in. */
export function escapeTags(text: string): string {
  return text.replace(/</gu, '\\u003c')
}

/** A tool result's plain text inside the usual untrusted-content frame. */
export function frameText(text: string): string {
  return `${REFERENCE_NOTICE}\n<references>\n${escapeTags(text)}\n</references>`
}

/** UTF-8 length of text. */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

/** A call the model can make, as the `next` of an event. */
export type NextCall = Readonly<Record<string, unknown>>

/** The `diff` call of a source between two of its versions. */
export function diffNext(cid: string, from: number, to: number): NextCall {
  return { op: 'diff', ref: cid, from, to }
}

/** Header fields of one event; absent or empty ones are left out. */
export interface EventHeader {
  readonly type: 'update' | 'verify'
  readonly cid: string
  readonly from: number
  readonly to: number
  readonly complete: boolean
  readonly readChanged?: readonly number[]
  /** Records whose own text is unchanged but an object they rest on moved on. */
  readonly basisChanged?: readonly number[]
  /** For those, the object the reader may read, as it was and is. */
  readonly basis?: ReadonlyArray<{ readonly ref: string; readonly from: string; readonly to: string; readonly added?: ReadonlyArray<{ readonly n: number; readonly role?: string }> }>
  /** The source's first records were rewritten, not just extended: the comparison is record by record. */
  readonly rewritten?: boolean
  /** The reader may not read the basis of some of them. */
  readonly access?: 'none'
  readonly added?: ReadonlyArray<{ readonly n: number; readonly role?: string; readonly clipped?: { readonly shown_bytes: number; readonly total_bytes: number } }>
  readonly removed?: readonly number[]
  readonly next?: NextCall
  readonly fork?: boolean
  /** `verify` only: what the reader cited (`null`: it declared nothing) and which of those changed. */
  readonly cites?: readonly string[] | null
  readonly stale?: readonly string[]
}

/** A header line and an optional body, without the wrapper: what a tool result shows. The body is not escaped; the frame around a tool result does it. */
export function eventLines(header: Record<string, unknown>, body?: string): string {
  return `${JSON.stringify(header)}${body ? `\n${body}` : ''}`
}

/** `<reference-event>` around a header and an optional body. The body is escaped here; the header holds only data we made. */
export function eventBlock(header: Record<string, unknown>, body?: string): string {
  return `<reference-event trust="untrusted">\n${JSON.stringify(header)}${body ? `\n${escapeTags(body)}` : ''}\n</reference-event>`
}

/** The JSON header of an update or verify event. */
export function eventHeader(info: EventHeader): Record<string, unknown> {
  return { type: info.type, ref: info.cid, from: info.from, to: info.to, complete: info.complete,
    ...(info.readChanged?.length ? { read_changed: info.readChanged } : {}),
    ...(info.basisChanged?.length ? { basis_changed: info.basisChanged } : {}),
    ...(info.basis?.length ? { basis: info.basis } : {}),
    ...(info.access ? { access: info.access } : {}),
    ...(info.rewritten ? { rewritten: true } : {}),
    ...(info.added?.length ? { added: info.added } : {}),
    ...(info.removed?.length ? { removed: info.removed } : {}),
    ...(info.next ? { next: info.next } : {}),
    ...(info.fork ? { handle: 'fork' } : {}),
    ...(info.cites !== undefined ? { cites: info.cites } : {}),
    ...(info.stale ? { stale: info.stale } : {}) }
}

/** Header fields that follow from a list of deltas. */
export function deltaFields(deltas: readonly RecordDelta[]): Pick<EventHeader, 'readChanged' | 'basisChanged' | 'added' | 'removed'> {
  return {
    readChanged: deltas.filter(delta => delta.kind === 'changed').map(delta => delta.n),
    basisChanged: deltas.filter(delta => delta.kind === 'basis').map(delta => delta.n).sort((a, b) => a - b),
    added: deltas.filter(delta => delta.kind === 'added').map(delta => ({ n: delta.n, ...(delta.role ? { role: delta.role } : {}), ...(delta.clipped ? { clipped: delta.clipped } : {}) })),
    removed: deltas.filter(delta => delta.kind === 'removed').map(delta => delta.n),
  }
}

/**
 * What the header says about the changed basis of `deltas`: per record the object the reader may read, as it was and is, else
 * `access: 'none'` (and then nothing of the object). `next` is the diff of the first readable one.
 */
export function basisFields(cid: string, deltas: readonly RecordDelta[]): Pick<EventHeader, 'basis' | 'access'> & { readonly next?: NextCall } {
  const basis: Array<{ ref: string; from: string; to: string; added?: ReadonlyArray<{ n: number; role?: string }> }> = []
  let blind = false, next: NextCall | undefined
  for (const delta of deltas) {
    if (delta.kind !== 'basis') continue
    if (!delta.basis?.length) blind = true
    for (const change of delta.basis ?? []) {
      if (change.cid === undefined) { blind = true; continue }
      basis.push({ ref: `${cid}#${delta.n}`, from: `${change.cid}@${change.from}`, to: `${change.cid}@${change.to}`, ...(change.added.length ? { added: change.added } : {}) })
      next ??= diffNext(change.cid, change.from, change.to)
    }
  }
  return { ...(basis.length ? { basis } : {}), ...(blind ? { access: 'none' as const } : {}), ...(next ? { next } : {}) }
}

/** The source's state as a header line with no body: a status. `complete` says the reader's records are unchanged. */
export function statusEvent(info: { cid: string; fromVersion: number; toVersion: number; deltas: readonly RecordDelta[]; inProgress?: boolean; rewritten?: boolean }): string {
  const changed = info.deltas.length > 0
  return eventLines(eventHeader({ type: 'update', cid: info.cid, from: info.fromVersion, to: info.toVersion, complete: !changed, ...deltaFields(info.deltas), ...(info.rewritten ? { rewritten: true } : {}),
    ...(changed ? { next: diffNext(info.cid, info.fromVersion, info.toVersion) } : {}) }))
}

// ---------------------------------------------------------------------------
// Tokens and the diff between two token lists.

const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu
const tokensOf = (text: string): string[] => text.match(TOKEN) ?? []
const isSpace = (token: string): boolean => /^\s/u.test(token)

/** A span where the two token lists differ: `a[aFrom, aTo)` became `b[bFrom, bTo)`. */
interface Span { aFrom: number; aTo: number; bFrom: number; bTo: number }

/** Largest middle (old tokens × new tokens) compared exactly; bigger ones count as one replaced span. */
const EXACT_LIMIT = 250_000

function spansOf(a: readonly string[], b: readonly string[]): Span[] {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const aEnd = a.length - tail, bEnd = b.length - tail
  const n = aEnd - head, m = bEnd - head
  if (n === 0 && m === 0) return []
  if (n === 0 || m === 0 || n * m > EXACT_LIMIT) return [{ aFrom: head, aTo: aEnd, bFrom: head, bTo: bEnd }]
  // Longest common subsequence over the middle, then the gaps between matches are the spans.
  const width = m + 1
  const table = new Uint32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    table[i * width + j] = a[head + i] === b[head + j] ? table[(i + 1) * width + j + 1]! + 1
      : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
  }
  const spans: Span[] = []
  let i = 0, j = 0, open: Span | undefined
  const close = () => { if (open) { spans.push(open); open = undefined } }
  while (i < n || j < m) {
    if (i < n && j < m && a[head + i] === b[head + j]) { close(); i++; j++; continue }
    open ??= { aFrom: head + i, aTo: head + i, bFrom: head + j, bTo: head + j }
    if (j >= m || (i < n && table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) { i++; open.aTo = head + i } else { j++; open.bTo = head + j }
  }
  close()
  return spans
}

/** Join the tokens of `tokens[from, to)`. */
const joined = (tokens: readonly string[], from: number, to: number): string => tokens.slice(from, to).join('')

/** The start index so that `tokens[start, end)` holds `words` words ending at `end`, and no leading space. */
function contextStart(tokens: readonly string[], end: number, words: number): number {
  let start = end, seen = 0
  while (start > 0) {
    const token = tokens[start - 1]!
    if (!isSpace(token)) { if (seen === words) break; seen++ }
    start--
  }
  while (start < end && isSpace(tokens[start]!)) start++
  return start
}
/** The end index so that `tokens[start, end)` holds `words` words starting at `start`, and no trailing space. */
function contextEnd(tokens: readonly string[], start: number, words: number): number {
  let end = start, seen = 0
  while (end < tokens.length) {
    const token = tokens[end]!
    if (!isSpace(token)) { if (seen === words) break; seen++ }
    end++
  }
  while (end > start && isSpace(tokens[end - 1]!)) end--
  return end
}
const wordsBetween = (tokens: readonly string[], from: number, to: number): number => tokens.slice(from, to).filter(token => !isSpace(token)).length

/** Old and new line text for each hunk of a changed record. */
function hunksOf(before: string, after: string): Array<{ old: string; new: string }> {
  const a = tokensOf(before), b = tokensOf(after)
  const spans = spansOf(a, b)
  // Spans whose gap holds no more than the two contexts together share one hunk.
  const groups: Span[][] = []
  for (const span of spans) {
    const last = groups[groups.length - 1]
    const previous = last?.[last.length - 1]
    if (previous && wordsBetween(a, previous.aTo, span.aFrom) <= 2 * CONTEXT_WORDS) last!.push(span)
    else groups.push([span])
  }
  return groups.map(group => {
    const first = group[0]!, last = group[group.length - 1]!
    const from = contextStart(a, first.aFrom, CONTEXT_WORDS), to = contextEnd(a, last.aTo, CONTEXT_WORDS)
    // Context is common to both sides, so the new side takes the same words from `b`.
    const fromB = first.bFrom - (first.aFrom - from), toB = last.bTo + (to - last.aTo)
    const lead = from > 0 ? '…' : '', trail = to < a.length ? '…' : ''
    return { old: `${lead}${joined(a, from, to)}${trail}`, new: `${lead}${joined(b, fromB, toB)}${trail}` }
  })
}

function clip(text: string, max: number | undefined): string {
  if (max === undefined) return text
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…(+${chars.length - max} chars)`
}

/** The hunk header of a record: `@@ #7 user @@`, `@@ +#7 user @@` or `@@ -#7 user @@`. */
function hunkHeader(delta: RecordDelta): string {
  const mark = delta.kind === 'added' ? '+' : delta.kind === 'removed' ? '-' : ''
  return `@@ ${mark}#${delta.n}${delta.role ? ` ${delta.role}` : ''}${delta.kind === 'basis' ? ' basis' : ''} @@`
}

/**
 * One record as a hunk: its header, then the shorter of the word-level hunks and the whole-record pair.
 * Added records show only `+` lines, removed ones only `-` lines.
 */
export function renderRecordDiff(delta: RecordDelta, options: DiffOptions = {}): string {
  const old = delta.before === undefined ? undefined : delta.before === null ? null : normalize(delta.before)
  const now = delta.after === undefined ? undefined : normalize(delta.after)
  const oldLine = (text: string | null) => text === null ? '-(not retained)' : `-${clip(text, options.maxChars)}`
  const header = hunkHeader(delta)
  if (delta.kind === 'basis') return header
  if (delta.kind === 'added') return `${header}\n+${clip(now ?? '', options.maxChars)}`
  if (delta.kind === 'removed') return `${header}\n${oldLine(old === undefined ? '' : old)}`
  const whole = `${oldLine(old === undefined ? '' : old)}\n+${clip(now ?? '', options.maxChars)}`
  if (old === null || old === undefined || now === undefined) return `${header}\n${whole}`
  const hunks = hunksOf(old, now).map(hunk => `${oldLine(hunk.old)}\n+${clip(hunk.new, options.maxChars)}`).join('\n')
  return `${header}\n${utf8Bytes(hunks) < utf8Bytes(whole) ? hunks : whole}`
}

/** `diff --reference <cid>@a <cid>@b`, the first line of every diff body. */
export function diffLine(context: DiffContext): string {
  return `diff --reference ${context.cid}@${context.fromVersion} ${context.cid}@${context.toVersion}`
}

/** The diff line, then the hunks of several records. */
export function renderDiff(deltas: readonly RecordDelta[], context: DiffContext, options: DiffOptions = {}): string {
  return [diffLine(context), ...deltas.map(delta => renderRecordDiff(delta, options))].join('\n')
}

/** The call text that asks for a diff: the `next` object a model passes back. */
export function diffCall(cid: string, from?: number, to?: number, extra?: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ op: 'diff', ref: cid, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}), ...(extra ?? {}) })
}
