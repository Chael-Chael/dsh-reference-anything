/**
 * What a compaction hands to the reader's ledger.
 *
 * After a compaction the reader no longer holds the values it read; it holds
 * the newest ones, which the compaction fetched. That fact is written once, into
 * the log-only `rawOutput` of the `compaction/summary` event (the field exists
 * for a summarizer's own record; nothing shows it to a model), as one text block
 * starting with {@link CARRY_TAG}. {@link carryMessage} turns it back into a
 * ledger message of form `rebase`, placed where the summary event sits, so the
 * ledger replayed from the whole log ends up exactly where the manifest says.
 *
 * Fingerprints live here, in the log, and never in text a model sees.
 *
 * @module dsh-reference-anything/coherence/carry
 */

/** First line of the carry block. */
export const CARRY_TAG = 'reference-anything:rebase'

/** One source the reader was re-based on: the records it holds, as they are now. */
export interface CarriedSource {
  readonly source: string
  readonly id: string
  readonly label?: string
  /** The version of the source the reader is at after the compaction, and what it was already told about the objects behind it. */
  readonly pin?: { readonly n: number; readonly fp?: string }
  readonly told?: ReadonlyArray<{ readonly source: string; readonly id: string; readonly n: number; readonly fp?: string; readonly rows: ReadonlyArray<{ readonly n: number; readonly fp: string }> }>
  readonly items: ReadonlyArray<{ readonly n: number; readonly fp: string; readonly start?: number; readonly end?: number
    /** The value itself, clipped; kept so a later compaction can name it once when it is voided. Log-only. */
    readonly text?: string }>
}

/** The carry of one compaction. */
export interface Carry {
  readonly v: 1
  /** 1 for the first compaction of a session. */
  readonly layer: number
  readonly references: readonly CarriedSource[]
  /** Sources that could not be read at compaction: left out of the new head. */
  readonly dropped?: ReadonlyArray<{ readonly source: string; readonly id: string }>
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The log block that stores a carry. */
export function carryBlock(carry: Carry): { type: 'text'; text: string } {
  return { type: 'text', text: `${CARRY_TAG}\n${JSON.stringify(carry)}` }
}

/** The carry in a `compaction/summary` event's `rawOutput`, if it has one. */
export function readCarry(rawOutput: unknown): Carry | undefined {
  if (!Array.isArray(rawOutput)) return undefined
  for (const block of rawOutput) {
    if (!isObject(block) || block.type !== 'text' || typeof block.text !== 'string' || !block.text.startsWith(`${CARRY_TAG}\n`)) continue
    try {
      const value = JSON.parse(block.text.slice(CARRY_TAG.length + 1)) as unknown
      if (!isObject(value) || value.v !== 1 || !Array.isArray(value.references)) return undefined
      return value as unknown as Carry
    } catch { return undefined }
  }
  return undefined
}

/** The carry as a ledger message: a read of the newest values, at the position of the compaction. */
export function carryMessage(carry: Carry): { role: 'user'; source: unknown } {
  return { role: 'user', source: { kind: 'reference-anything', form: 'rebase', version: 1,
    references: carry.references.map(reference => ({ source: reference.source, id: reference.id, ...(reference.label ? { label: reference.label } : {}), items: reference.items,
      ...(reference.pin ? { pin: reference.pin } : {}), ...(reference.told?.length ? { basis: reference.told } : {}) })) } }
}
