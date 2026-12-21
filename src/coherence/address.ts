/**
 * Content addressing for coherence: normalized text, per-record fingerprints,
 * a version over a fingerprint sequence, and a record-by-record comparison.
 * Pure functions; fingerprints are metadata only and never reach the model.
 *
 * @module dsh-reference-anything/coherence/address
 */

import { fingerprint, type ObjectPin } from '../reference-source.ts'

/** A record number with the fingerprint of its normalized text. */
export interface RecordFingerprint {
  /** 1-based record number inside the source object. */
  readonly n: number
  readonly fp: string
}

/** Collapse every whitespace run to one space and trim both ends. */
export function normalize(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/** Fingerprint of one record's normalized text. */
export function textFingerprint(text: string): string {
  return fingerprint(normalize(text))
}

/** Per-record fingerprints, in the order given. */
export function itemFingerprints(items: ReadonlyArray<{ readonly n: number; readonly text: string }>): RecordFingerprint[] {
  return items.map(item => ({ n: item.n, fp: textFingerprint(item.text) }))
}

/** One fingerprint standing for a whole sequence (order and numbers matter). */
export function versionOf(fingerprints: readonly RecordFingerprint[]): string {
  return fingerprint(JSON.stringify(fingerprints.map(item => [item.n, item.fp])))
}

/** What happened to one record between two sequences. */
export interface RecordChange {
  readonly n: number
  readonly kind: 'changed' | 'added' | 'removed'
}

/** Compare two sequences by record number; the result is sorted by `n`. Equal records are not reported. */
export function compare(oldFps: readonly RecordFingerprint[], newFps: readonly RecordFingerprint[]): RecordChange[] {
  const before = new Map(oldFps.map(item => [item.n, item.fp]))
  const after = new Map(newFps.map(item => [item.n, item.fp]))
  const changes: RecordChange[] = []
  for (const [n, fp] of after) {
    const old = before.get(n)
    if (old === undefined) changes.push({ n, kind: 'added' })
    else if (old !== fp) changes.push({ n, kind: 'changed' })
  }
  for (const n of before.keys()) if (!after.has(n)) changes.push({ n, kind: 'removed' })
  return changes.sort((a, b) => a.n - b.n)
}

/** Hash over the first `n` records of a sequence. Equal while the object only grows; different once any of them is rewritten. */
export function prefixFp(fingerprints: readonly RecordFingerprint[], n: number): string {
  return versionOf(fingerprints.filter(item => item.n <= n))
}

const pinned = new WeakMap<object, ObjectPin>()
/** The pin of a whole object's records (computed once per loaded array). */
export function pinOf(items: ReadonlyArray<{ readonly text: string }>): ObjectPin {
  let known = pinned.get(items)
  if (!known) {
    known = { n: items.length, fp: versionOf(items.map((item, index) => ({ n: index + 1, fp: textFingerprint(item.text) }))) }
    pinned.set(items, known)
  }
  return known
}
