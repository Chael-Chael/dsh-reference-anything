/**
 * Provenance: where injected content came from, who said it, and what an
 * answer drew on; with the mechanism on (`coherence.provenance`), a correction
 * to a source reaches readers who only have it through another session.
 *
 * - **Tags.** Every block the plugin injects (a preview, a read result, a push)
 *   records `{cid, source, id, n, version?, speaker, trust: 'untrusted'}` per
 *   record in message metadata. The model never sees it. `speaker` comes from
 *   the record's role and the source's own `human` flag, never from its text.
 * - **Derivation.** An assistant message draws on the `[cid#n]` records it
 *   cites; with no citation, on every record read so far in its turn (coarse
 *   on purpose). {@link provenanceOf} computes it from a message log alone, so
 *   nothing is stored.
 * - **Basis.** When reader C reads session B, which itself read A, B's records
 *   say which of A's records they embed or drew on (their basis), and the
 *   version of A (record count and prefix hash) B took them at. C's watcher
 *   follows those pins (see `watch.ts`): when A moved on in a way that matters,
 *   C is told that B's record rests on something that changed.
 * - **Unauthorized relay.** A record of B that embeds A's verbatim content is
 *   replaced, for a reader who may not read A, by {@link NO_ACCESS_NOTICE}.
 *   This is decided by B's structure (its metadata), never by matching text.
 *
 * Fingerprints stay in metadata and never reach the model. Pure functions
 * except {@link mayReadFor}, which only asks the registry about access.
 *
 * @module dsh-reference-anything/coherence/provenance
 */

import type { Session } from '@deepseek-ai/dsh-session'
import type ReferenceRuntime from '../index.ts'
import type { EmbeddedRecord, ItemProvenance, ObjectPin, ReferenceCall } from '../reference-source.ts'
import { cidOf } from './cid.ts'
import { matchesCid, parseCitations, readReferences, sourceKey, type LedgerMessage } from './ledger.ts'

/** What stands in place of content the reader may not see. */
export const NO_ACCESS_NOTICE = '[restricted: outside your access]'

export type Speaker = 'user' | 'assistant' | 'tool' | 'reasoning'

/** One tagged record, as written into message metadata. */
export interface Provenance {
  /** The source's cid; the model's name for it. */
  readonly cid: string
  readonly source: string
  readonly id: string
  readonly n: number
  readonly version?: number
  readonly speaker?: Speaker
  readonly trust: 'untrusted'
}

/**
 * Who said a record. A source's own `human` flag decides between a person and
 * injected or tool content; without it the role alone is used. A record whose
 * role is none of these has no speaker.
 */
export function speakerOf(record: { readonly role?: string; readonly human?: boolean }, toolOutput = false): Speaker | undefined {
  if (toolOutput) return 'tool'
  if (record.role === 'assistant') return 'assistant'
  if (record.role === 'reasoning') return 'reasoning'
  if (record.role === 'user') return record.human === false ? 'tool' : 'user'
  return undefined
}

/** Tags for the records one block showed. `version` is included only when the writer knows it. */
export function tagRecords(ref: { readonly source: string; readonly id: string },
  records: ReadonlyArray<{ readonly n: number; readonly role?: string; readonly human?: boolean; readonly toolOutput?: boolean }>, version?: number): Provenance[] {
  return records.map(record => {
    const speaker = speakerOf(record, record.toolOutput === true)
    return { cid: cidOf(ref.source, ref.id), source: ref.source, id: ref.id, n: record.n, ...(version !== undefined ? { version } : {}), ...(speaker ? { speaker } : {}), trust: 'untrusted' as const }
  })
}

// ---------------------------------------------------------------------------
// Derivation, from a log alone.

/** What each message of a log embeds (records shown in it) and, for an assistant message, draws on. */
export interface Embedding {
  readonly embeds: readonly EmbeddedRecord[]
  readonly derives: readonly EmbeddedRecord[]
}
const NONE: Embedding = { embeds: [], derives: [] }

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null }
const textOf = (message: LedgerMessage): string => (message.content ?? []).flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n')

/** A person started a new turn: its message is the user's own, not injected. */
function startsTurn(message: LedgerMessage): boolean {
  return message.role === 'user' && isRecord(message.source) && message.source.kind === 'user'
}

/**
 * For each message of a session log, the records of other objects it embeds
 * and the ones it draws on. A citation `[cid#3]` names the object by its cid.
 * @param messages - the session's model messages with tool-result `meta` joined, oldest first.
 */
export function provenanceOf(messages: readonly LedgerMessage[]): Embedding[] {
  const keys = new Map<string, { source: string; id: string }>()
  const known = new Map<string, { fp: string; pin?: ObjectPin }>() // `${source key}#${n}` -> latest whole-record fingerprint and the object's pin then
  let turn = new Map<string, EmbeddedRecord>()       // records read in the current turn, in first-read order
  return messages.map(message => {
    if (startsTurn(message)) turn = new Map()
    const read = readReferences(message.source) ?? (isRecord(message.meta) ? readReferences(message.meta.source) : undefined)
    if (read) {
      const embeds: EmbeddedRecord[] = []
      for (const reference of read.references) {
        const key = sourceKey(reference.source, reference.id)
        if (!keys.has(key)) keys.set(key, { source: reference.source, id: reference.id })
        for (const item of reference.items) {
          const record: EmbeddedRecord = { source: reference.source, id: reference.id, n: item.n, fp: item.fp, ...(reference.pin ? { pin: reference.pin } : {}),
            ...(item.start !== undefined && item.end !== undefined ? { start: item.start, end: item.end } : {}) }
          embeds.push(record)
          if (record.start === undefined) {
            known.set(`${key}#${item.n}`, { fp: item.fp, ...(reference.pin ? { pin: reference.pin } : {}) })
            turn.set(`${key}#${item.n}`, record)
          }
        }
      }
      return { embeds, derives: [] }
    }
    if (message.role !== 'assistant') return NONE
    const cited = parseCitations(textOf(message))
    const derives: EmbeddedRecord[] = []
    if (cited.length) {
      for (const { cid, n } of cited) {
        const key = [...keys].find(([, ref]) => matchesCid(cid, ref))?.[0]
        const seen = key === undefined ? undefined : known.get(`${key}#${n}`)
        if (key !== undefined && seen !== undefined && !derives.some(row => row.n === n && sourceKey(row.source, row.id) === key)) derives.push({ ...keys.get(key)!, n, fp: seen.fp, ...(seen.pin ? { pin: seen.pin } : {}) })
      }
    } else derives.push(...turn.values())
    return derives.length ? { embeds: [], derives } : NONE
  })
}

/** Provenance of the records of a loaded object, from its own message log: `records[i]` came from `messages[indices[i]]`. */
export function itemProvenance(embedding: Embedding): ItemProvenance | undefined {
  return embedding.embeds.length || embedding.derives.length
    ? { ...(embedding.embeds.length ? { embeds: embedding.embeds } : {}), ...(embedding.derives.length ? { derives: embedding.derives } : {}) } : undefined
}

// ---------------------------------------------------------------------------
// Basis.

/** The records a record rests on: what it embeds and what it draws on. */
export function basisRows(provenance: ItemProvenance | undefined): EmbeddedRecord[] {
  return provenance ? [...(provenance.embeds ?? []), ...(provenance.derives ?? [])] : []
}

// ---------------------------------------------------------------------------
// Unauthorized relay.

/**
 * Whether the reader behind `session` may read an object right now: a grant
 * from its user, the source switched on, directories allowed. Never the
 * source's "needs no @" shortcut, which scans directories. Answers are kept
 * for the life of the call.
 */
export function mayReadFor(references: Pick<ReferenceRuntime, 'plugin' | 'assertPluginGranted'>, session: Session | undefined,
  call: Omit<ReferenceCall, 'mayRead'>): NonNullable<ReferenceCall['mayRead']> {
  const answers = new Map<string, Promise<boolean>>()
  return (source, id) => {
    const key = sourceKey(source, id)
    let answer = answers.get(key)
    if (!answer) {
      answer = (async () => {
        const plugin = references.plugin(source)
        if (!plugin) return false
        try {
          await references.assertPluginGranted(session, { ...plugin, ungated: undefined }, id, call)
          await plugin.check?.(id, call.signal)
          return true
        } catch { return false }
      })()
      answers.set(key, answer)
    }
    return answer
  }
}

/**
 * A reader's view of records that embed other objects: a record whose
 * embedded objects the reader may not all read shows {@link NO_ACCESS_NOTICE}
 * instead of its text. Records keep their numbers and provenance. Without a
 * `mayRead` the reader may read nothing else, so every embedding record is hidden.
 */
export async function relayView<T extends { readonly text: string; readonly provenance?: ItemProvenance }>(items: readonly T[], mayRead: ReferenceCall['mayRead']): Promise<T[]> {
  const verdicts = new Map<string, boolean>()
  const allowed = async (source: string, id: string) => {
    const key = sourceKey(source, id)
    let verdict = verdicts.get(key)
    if (verdict === undefined) { verdict = mayRead ? await mayRead(source, id) : false; verdicts.set(key, verdict) }
    return verdict
  }
  const out: T[] = []
  for (const item of items) {
    let visible = true
    for (const row of item.provenance?.embeds ?? []) if (!await allowed(row.source, row.id)) { visible = false; break }
    out.push(visible ? item : { ...item, text: NO_ACCESS_NOTICE })
  }
  return out
}
