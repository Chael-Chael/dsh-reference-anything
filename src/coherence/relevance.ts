/**
 * Which changes of a source matter to a reader, decided from structure alone.
 *
 * The inputs are fields and fingerprints: a record's role, whether the source's
 * own structure says a person wrote it (`human`), whether it is numbered past
 * what the reader knew existed, whether it is one the reader read and whether
 * its fingerprint still equals what was read, whether the source's newest turn
 * has closed, and the `[cid#n]` citations the reader wrote itself. Nothing
 * here looks at what the words say, scores them, or matches them against a
 * list: what a change means is left to the reader model.
 *
 * The five classes:
 * 1. a person's new message the reader has not seen (`human`),
 * 2. a record the reader read has changed, or a record it rests on has (`edited`),
 * 3. the source's turn ended after new assistant records (`conclusion`),
 * 4. new assistant output while the turn is still running (`output`),
 * 5. anything else (nothing is returned for it).
 *
 * @module dsh-reference-anything/coherence/relevance
 */

import type { CoherenceRelevance } from './config.ts'
import { sameCid, type Ledger, type SourceLedger } from './ledger.ts'
import type { RecordDelta } from './render.ts'
import type { SourceReport } from './state.ts'

/** A person's message in the source that the reader has not seen. */
export interface HumanRecord {
  readonly n: number
  readonly text: string
}

/** The latest compaction summary of the source. */
export interface SummaryRecord {
  readonly n: number
  readonly text: string
  /** It was written after what the reader knew, so it already covers the change. */
  readonly newer: boolean
}

/** Everything one source's change breaks down into. */
export interface Classified {
  readonly entry: SourceLedger
  readonly report: SourceReport
  /** Class 1. */
  readonly human: readonly HumanRecord[]
  /** Class 2: every record the reader read that changed or vanished. */
  readonly edited: readonly RecordDelta[]
  /** The part of `edited` the reader depends on (cited, or any when `read-set`). */
  readonly depended: readonly RecordDelta[]
  /** Class 3: new assistant records after which the source's turn closed. */
  readonly conclusion?: { readonly summary?: SummaryRecord; readonly lastAssistant?: { readonly n: number; readonly text: string } }
  /** Class 4. */
  readonly output: boolean
  /** The reader cited this source at least once. */
  readonly declared: boolean
  /** The source's newest turn is still running. */
  readonly inProgress: boolean
}

/** Whether a record's author is a person, by the source's own structural flag. A source with no reliable flag (`undefined`) is treated as not human. */
function isHuman(record: { readonly human?: boolean }): boolean {
  return record.human === true
}

/**
 * Break one source's change into the classes.
 * @param relevance - `declared`: only cited records count as depended on; `read-set`: every record read does.
 */
export function classify(ledger: Ledger, entry: SourceLedger, report: SourceReport, relevance: CoherenceRelevance): Classified {
  const records = report.records.items
  // What the reader knew existed. With no baseline at all (nothing was ever shown) nothing can be called new.
  const baseline = entry.tail
  const known = baseline > 0
  const human: HumanRecord[] = []
  let newAssistant = false
  let lastAssistant: { n: number; text: string } | undefined
  let summary: SummaryRecord | undefined
  for (const record of records) {
    if (record.role === 'summary') summary = { n: record.n, text: record.text, newer: record.n > baseline }
    if (record.role === 'assistant') {
      if (known && record.n > baseline) newAssistant = true
      lastAssistant = { n: record.n, text: record.text }
    }
    // Numbered past the baseline, so the reader cannot have read it.
    if (known && record.n > baseline && isHuman(record)) human.push({ n: record.n, text: record.text })
  }
  const citations = ledger.citations.filter(citation => sameCid(citation.cid, entry.cid))
  const cited = new Set(citations.map(citation => citation.n))
  const depended = report.deltas.filter(delta => relevance === 'read-set' || cited.has(delta.n))
  const inProgress = report.inProgress
  const conclusion = newAssistant && !inProgress ? { ...(summary ? { summary } : {}), ...(lastAssistant ? { lastAssistant } : {}) } : undefined
  return { entry, report, human, edited: report.deltas, depended, ...(conclusion ? { conclusion } : {}),
    output: newAssistant && inProgress, declared: citations.length > 0, inProgress }
}

/**
 * What the check before the answer is handed over should deliver for this
 * source, or undefined when nothing needs saying. Only a person's new message
 * and an edit to a record the reader read count; new assistant replies and
 * tool outputs never stop a turn (a conclusion reaches the reader through the
 * early push at a turn start instead). `depended` means the reader's own
 * declarations tie it to the change; `conservative` means it has declared
 * nothing about the source, so the change might matter and the reader is asked
 * to judge.
 */
export function atBoundary(change: Classified, relevance: CoherenceRelevance): 'depended' | 'conservative' | undefined {
  if (change.human.length > 0) return relevance === 'read-set' || change.declared ? 'depended' : 'conservative'
  if (change.edited.length === 0 || change.inProgress) return undefined
  if (relevance === 'read-set') return 'depended'
  if (!change.declared) return 'conservative'
  // Declared: an edit matters only when a cited record changed.
  return change.depended.length > 0 ? 'depended' : undefined
}
