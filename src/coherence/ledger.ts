/**
 * The read-set ledger of one reader session.
 *
 * There is no stored authority: {@link rebuildLedger} replays the reader's
 * messages and the `source` metadata the plugin attached to them. For each
 * referenced object it recovers its global id (`cid`, see `cid.ts`; 8
 * characters, 10 for a colliding pair), small-integer versions (1, 2, 3… in the
 * order distinct versions were observed), what was read, what the assistant
 * cited as `[cid#n]`, and which coherence pushes were already delivered. Pure
 * functions, no I/O.
 *
 * Fingerprints live only here and in metadata; the model sees cids and small
 * version numbers, never fingerprints.
 *
 * @module dsh-reference-anything/coherence/ledger
 */

import type { ObjectPin } from '../reference-source.ts'
import { assignCids, cidOf } from './cid.ts'

/** How a record reached the reader. */
export type ReadVia = 'preview' | 'read' | 'search'

/**
 * An object the reader was told moved on while records it read rest on it: where it stands now, and the fingerprints of the
 * records of it that were used.
 */
export interface BasisTold {
  readonly source: string
  readonly id: string
  readonly n: number
  readonly fp?: string
  readonly rows: ReadonlyArray<{ readonly n: number; readonly fp: string }>
}

/** One record the reader has seen, with the record count of its object at that time. */
export interface ReadRecord {
  readonly version: number
  /** 1-based record number inside the source object. */
  readonly n: number
  readonly fingerprint: string
  /** Code-point range when only a fragment of the record was shown. */
  readonly range?: { readonly start: number; readonly end: number }
  readonly via: ReadVia
  /** Index of the carrying message in the replayed list. */
  readonly seq: number
  /** Set on a read that is a compaction's carry (the values the reader was re-based onto), not something the reader saw. */
  readonly rebase?: true
}

/** Everything known about one (source, id) for this reader. */
export interface SourceLedger {
  readonly source: string
  readonly id: string
  /** Global id of the object (8 characters, 10 when another entry of this ledger shares the short one). */
  readonly cid: string
  readonly label?: string
  /**
   * The version of the object the reader's newest observation saw: its record count and a hash over those records. The ledger is
   * the reader's lockfile: this is the pin, `reads` are the records used from it.
   */
  readonly pin?: ObjectPin
  /** Pins of objects behind this one (what its records rest on) that a push already told the reader about, so the same change is not told twice. */
  readonly told?: readonly BasisTold[]
  readonly reads: readonly ReadRecord[]
  /**
   * The highest record number the reader knows exists: the source's size when a
   * preview or a whole-source observation saw its end, never less than the
   * highest record read. Records numbered above it are new to the reader.
   */
  readonly tail: number
}

/** A `[cid#n]` the assistant wrote. */
export interface Citation {
  readonly cid: string
  readonly n: number
  readonly seq: number
}

/** Metadata of a delivered push (written from batch 3 on). */
export interface CoherencePushMeta {
  readonly kind: 'reference-anything'
  readonly form: 'coherence'
  readonly version?: number
  readonly references?: ReadonlyArray<{ readonly cid?: string; readonly source?: string; readonly id?: string; readonly fromVersion?: number; readonly toVersion?: number;
    readonly ns?: readonly number[]; readonly versionFp?: string; readonly pin?: ObjectPin; readonly basis?: readonly BasisTold[];
    /** The push showed the changed text itself, not just where to find it. */
    readonly shown?: boolean }>
  readonly [key: string]: unknown
}
/** A push found in the log. */
export interface DeliveredPush {
  readonly seq: number
  readonly meta: CoherencePushMeta
}

/** One reference inside read metadata. */
export interface ReadMetaReference {
  readonly source: string
  readonly id: string
  readonly label?: string
  readonly cid?: string
  /** Record count of the object when this was made (informational; replay uses `pin`). */
  readonly version?: number
  readonly versionFp?: string
  readonly firstN?: number
  readonly lastN?: number
  /** Records the source held when a preview showed its newest ones. */
  readonly total?: number
  readonly items?: ReadonlyArray<{ readonly n: number; readonly fp: string; readonly start?: number; readonly end?: number }>
  /** The version of the whole object when this result was made. */
  readonly pin?: ObjectPin
  /** Pins of objects behind this one that this push told the reader about. */
  readonly basis?: readonly BasisTold[]
  /** The whole source as it was when this result was made (status, diff). */
  readonly full?: FullObservation
  /** The read continued a version the source had moved past. */
  readonly pinned?: boolean
  /** Where each shown record came from, for the model-invisible log only (see `provenance.ts`). */
  readonly provenance?: ReadonlyArray<{ readonly n: number; readonly speaker?: string; readonly version?: number; readonly trust: 'untrusted' }>
}

/** Every record of a source, fingerprinted: what makes a version a version of the whole source. */
export interface FullObservation {
  readonly versionFp: string
  readonly items: ReadonlyArray<{ readonly n: number; readonly fp: string }>
  /** Current fingerprints of the fragments the reader holds, so fragments can be compared too. */
  readonly fragments?: ReadonlyArray<{ readonly n: number; readonly start: number; readonly end: number; readonly fp: string }>
}

/** The ledger of one reader. */
export interface Ledger {
  /** In first-reference order. */
  readonly sources: readonly SourceLedger[]
  readonly citations: readonly Citation[]
  readonly pushes: readonly DeliveredPush[]
}

/** The least a message must offer to be replayed. */
export interface LedgerMessage {
  readonly role: string
  readonly source?: unknown
  /** The tool-result `meta` of a tool message; its `source` is read like a message `source`. */
  readonly meta?: unknown
  readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}

const CID = /^(?:[0-9a-hjkmnp-tv-z]{8}|[0-9a-hjkmnp-tv-z]{10})$/u
/** Whether text is shaped like a cid. */
export const isCid = (text: unknown): text is string => typeof text === 'string' && CID.test(text)

/** Whether two cids name the same object: the long form starts with the short one. */
export const sameCid = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a)

/** Whether a cid (8 or 10 characters) names this object; a cid written before a collision lengthened it still does. */
export function matchesCid(cid: string, ref: { readonly source: string; readonly id: string }): boolean {
  return cidOf(ref.source, ref.id, cid.length) === cid
}

const sourceKey2 = (ref: { readonly source: string; readonly id: string }): string => `${ref.source}:${ref.id}`

/** Stable map key for a (source, id). */
export function sourceKey(source: string, id: string): string {
  return JSON.stringify([source, id])
}

// A coherence push shows the reader the new values of what it pushed, so it counts as a read of them.
const READ_FORMS = new Map<string, ReadVia>([['recall', 'preview'], ['read', 'read'], ['search', 'search'], ['status', 'read'], ['diff', 'read'], ['coherence', 'read'],
  // A compaction re-bases the reader onto the newest values of what it read (see rebase.ts); its carry is a read of those.
  ['rebase', 'read']])

/** The version and fingerprints a read adds to a ledger. */
interface Observation {
  readonly source: string
  readonly id: string
  readonly label?: string
  readonly items: ReadonlyArray<{ readonly n: number; readonly fp: string; readonly start?: number; readonly end?: number }>
  readonly full?: FullObservation
  readonly pinned?: boolean
  /** The source's size at this observation, when it reached the end. */
  readonly tail?: number
  readonly pin?: ObjectPin
  readonly basis?: readonly BasisTold[]
}

function recordKey(item: { readonly n: number; readonly start?: number; readonly end?: number }): string {
  return item.start === undefined || item.end === undefined ? String(item.n) : `${item.n}:${item.start}-${item.end}`
}

interface Mutable {
  source: string; id: string; label?: string
  pin?: ObjectPin
  told: Map<string, BasisTold>
  reads: ReadRecord[]
  tail: number
}

function observe(table: Map<string, Mutable>, observation: Observation, via: ReadVia, seq: number, rebase = false): void {
  const key = sourceKey(observation.source, observation.id)
  let entry = table.get(key)
  if (!entry) {
    entry = { source: observation.source, id: observation.id, told: new Map(), reads: [], tail: 0 }
    table.set(key, entry)
  }
  if (observation.label) entry.label = observation.label
  entry.tail = Math.max(entry.tail, observation.tail ?? 0, ...(observation.full?.items ?? []).map(item => item.n), ...observation.items.map(item => item.n))
  const full = observation.full
  const pin = observation.pin ?? (full ? { n: full.items.length, fp: full.versionFp } : undefined)
  // The record count of the object at this observation; what a read that cannot say is left to the highest record it showed.
  const version = pin?.n ?? observation.tail ?? Math.max(0, ...observation.items.map(item => item.n))
  if (pin && !observation.pinned && (!entry.pin || pin.n >= entry.pin.n)) entry.pin = pin
  for (const row of observation.basis ?? []) {
    const key = sourceKey(row.source, row.id), known = entry.told.get(key)
    if (!known || row.n >= known.n) entry.told.set(key, row)
  }
  for (const item of observation.items) {
    entry.reads.push({ version, n: item.n, fingerprint: item.fp, via, seq, ...(rebase ? { rebase: true as const } : {}),
      ...(item.start !== undefined && item.end !== undefined ? { range: { start: item.start, end: item.end } } : {}) })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function pinOf(value: unknown): ObjectPin | undefined {
  return isRecord(value) && Number.isSafeInteger(value.n) && (value.n as number) >= 0 ? { n: value.n as number, ...(typeof value.fp === 'string' ? { fp: value.fp } : {}) } : undefined
}

function toldOf(value: unknown): BasisTold[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(row => {
    const pin = pinOf(row)
    if (!isRecord(row) || !pin || typeof row.source !== 'string' || typeof row.id !== 'string') return []
    const rows = Array.isArray(row.rows) ? row.rows.filter((item): item is { n: number; fp: string } => isRecord(item) && Number.isSafeInteger(item.n) && typeof item.fp === 'string') : []
    return [{ source: row.source, id: row.id, ...pin, rows }]
  })
}

function fullOf(value: unknown): FullObservation | undefined {
  if (!isRecord(value) || typeof value.versionFp !== 'string' || !Array.isArray(value.items)) return undefined
  const items = value.items.filter((item): item is { n: number; fp: string } => isRecord(item) && Number.isSafeInteger(item.n) && typeof item.fp === 'string')
  const fragments = Array.isArray(value.fragments) ? value.fragments.filter((part): part is { n: number; start: number; end: number; fp: string } =>
    isRecord(part) && Number.isSafeInteger(part.n) && Number.isSafeInteger(part.start) && Number.isSafeInteger(part.end) && typeof part.fp === 'string') : undefined
  return { versionFp: value.versionFp, items, ...(fragments?.length ? { fragments } : {}) }
}

export function readReferences(source: unknown): { via: ReadVia; references: Observation[] } | undefined {
  if (!isRecord(source) || source.kind !== 'reference-anything' || typeof source.form !== 'string') return undefined
  const via = READ_FORMS.get(source.form)
  if (!via || !Array.isArray(source.references)) return undefined
  const references: Observation[] = []
  for (const raw of source.references as unknown[]) {
    if (!isRecord(raw) || typeof raw.source !== 'string' || typeof raw.id !== 'string') continue
    const items = Array.isArray(raw.items) ? raw.items.filter((item): item is { n: number; fp: string; start?: number; end?: number } =>
      isRecord(item) && Number.isSafeInteger(item.n) && typeof item.fp === 'string') : []
    // Old logs may carry entries about a source reached through another (`via`); that path is gone, so they are left out.
    if (raw.via !== undefined) continue
    const full = fullOf(raw.full), pin = pinOf(raw.pin), basis = toldOf(raw.basis)
    references.push({ source: raw.source, id: raw.id, ...(typeof raw.label === 'string' ? { label: raw.label } : {}), items,
      ...(Number.isSafeInteger(raw.total) && (raw.total as number) > 0 ? { tail: raw.total as number } : {}),
      ...(pin ? { pin } : {}), ...(basis.length ? { basis } : {}),
      ...(full ? { full } : {}), ...(raw.pinned === true ? { pinned: true } : {}) })
  }
  return { via, references }
}

/**
 * Assistant text with fenced code removed. An unterminated fence runs to the end.
 */
export function stripCodeFences(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/gu, '')
}

/** Most records one cited range `[cid#a-b]` stands for. */
const MAX_CITED_RANGE = 200

/** Every `[cid#n]` (and `[cid#a-b]`, one citation per record) in text outside code fences, in order of appearance. */
export function parseCitations(text: string): Array<{ cid: string; n: number }> {
  const found: Array<{ cid: string; n: number }> = []
  for (const match of stripCodeFences(text).matchAll(/\[([0-9a-hjkmnp-tv-z]{8}|[0-9a-hjkmnp-tv-z]{10})#([1-9]\d*)(?:-([1-9]\d*))?\]/gu)) {
    const from = Number(match[2]), to = match[3] === undefined ? from : Number(match[3])
    if (to < from) continue
    for (let n = from; n <= Math.min(to, from + MAX_CITED_RANGE - 1); n++) found.push({ cid: match[1]!, n })
  }
  return found
}

/**
 * Replay a reader's messages into a ledger.
 * @param messages - the session's model messages, oldest first.
 */
export function rebuildLedger(messages: readonly LedgerMessage[]): Ledger {
  const table = new Map<string, Mutable>()
  const citations: Citation[] = []
  const pushes: DeliveredPush[] = []
  messages.forEach((message, seq) => {
    // A tool result carries its record in the tool-result `meta`; a user message in its `source`.
    const read = readReferences(message.source) ?? (isRecord(message.meta) ? readReferences(message.meta.source) : undefined)
    if (read) for (const reference of read.references) observe(table, reference, read.via, seq,
      isRecord(message.source) && message.source.form === 'rebase')
    if (isRecord(message.source) && message.source.kind === 'reference-anything' && message.source.form === 'coherence') {
      pushes.push({ seq, meta: message.source as CoherencePushMeta })
    }
    if (message.role === 'assistant') for (const block of message.content ?? []) {
      if (block.type === 'text' && typeof block.text === 'string') for (const found of parseCitations(block.text)) citations.push({ ...found, seq })
    }
  })
  const cids = assignCids([...table.values()])
  return { sources: [...table.values()].map(({ told, ...entry }) => ({ ...entry, ...(told.size ? { told: [...told.values()] } : {}), cid: cids.get(sourceKey2(entry))! })), citations, pushes }
}

/** The ledger entry for a source, if the reader has referenced it. */
export function findSource(ledger: Ledger, source: string, id: string): SourceLedger | undefined {
  return ledger.sources.find(entry => entry.source === source && entry.id === id)
}

/**
 * Cids for the sources a new message references, without changing the ledger:
 * the ledger's sources and the new ones are assigned together, so a pair whose short cids collide both get the long one.
 */
export function cidsFor(ledger: Ledger, keys: ReadonlyArray<{ readonly source: string; readonly id: string }>): string[] {
  const all = assignCids([...ledger.sources, ...keys])
  return keys.map(key => all.get(sourceKey2(key))!)
}

/** For each record (or fragment) the reader holds, its newest read; in record order. */
export function latestReads(entry: SourceLedger): ReadRecord[] {
  const newest = new Map<string, ReadRecord>()
  for (const read of entry.reads) {
    const key = recordKey({ n: read.n, ...(read.range ?? {}) })
    const known = newest.get(key)
    if (!known || read.seq >= known.seq) newest.set(key, read)
  }
  return [...newest.values()].sort((a, b) => a.n - b.n || (a.range?.start ?? 0) - (b.range?.start ?? 0))
}
