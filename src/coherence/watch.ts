/**
 * Watching the sources a reader depends on.
 *
 * Before a reader's step, for every source in its ledger: recheck the source's
 * own switches and the reader's grant, take the plugin's cheap probe (for a
 * local session file, its mtime and size), and reload the whole object only
 * when the probe differs from the last one seen. The records, fingerprinted,
 * are then compared with what the reader read ({@link reportOf}).
 *
 * The cache lives in memory, per (source, id), and holds at most
 * {@link CACHE_ENTRIES} objects. It never grants anything: every call to
 * {@link Watcher.observe} rechecks access for the asking reader first.
 *
 * @module dsh-reference-anything/coherence/watch
 */

import type { Session } from '@deepseek-ai/dsh-session'
import type ReferenceRuntime from '../index.ts'
import type { EmbeddedRecord, ReferenceCall, ReferenceRecords, ReferenceSourcePlugin } from '../reference-source.ts'
import { prefixFp } from './address.ts'
import { cidsFor, latestReads, sourceKey, type BasisTold, type Ledger, type LedgerMessage, type SourceLedger } from './ledger.ts'
import { basisRows, mayReadFor } from './provenance.ts'
import { everyRecord, fullObservation, reportOf, type BasisView, type SourceReport } from './state.ts'
import type { BasisChange } from './render.ts'

/** Objects whose records stay cached. */
export const CACHE_ENTRIES = 16
/** The budget a watcher read passes to plugins; it only bounds paging, nothing here is shown unbounded. */
const WATCH_BUDGET = 16_384

/** One source of a reader, compared with what the reader read. */
export interface Observation {
  readonly entry: SourceLedger
  readonly plugin: ReferenceSourcePlugin
  readonly report: SourceReport
  /** The records came from the cache: the probe had not changed. */
  readonly cached: boolean
}

/** What a watcher is asked to follow beyond the reader's own sources. */
export interface WatchOptions {
  /** `coherence.provenance`: records are shown to the reader through its own access, and the records they rest on are followed (see {@link Watcher.observe}). */
  readonly provenance?: boolean
}

/** The part of the registry a watcher uses. */
export type Registry = Pick<ReferenceRuntime, 'plugin' | 'assertPluginGranted'>

/**
 * The reader's own log, read back after a compaction (`dsh-session` object `<session>` or its `>history` child), is not a
 * source anyone changes under it: watching it would push its own human messages to itself.
 */
export function isOwnLog(source: string, id: string, session: { readonly id: unknown } | undefined): boolean {
  return source === 'dsh-session' && session !== undefined && id.split('>')[0] === String(session.id)
}

/** A watcher with its own cache. */
export class Watcher {
  private readonly cache = new Map<string, { probe: string; records: ReferenceRecords }>()

  /** Objects currently cached (for tests and diagnostics). */
  get size(): number { return this.cache.size }

  /** Drop everything cached. */
  clear(): void { this.cache.clear() }

  /** The object's records and whether they came from the cache. Rechecks access every time. */
  async records(plugin: ReferenceSourcePlugin, id: string, call: ReferenceCall, viewer = ''): Promise<{ records: ReferenceRecords; cached: boolean }> {
    call.signal.throwIfAborted()
    await plugin.check?.(id, call.signal)
    // What a reader sees of a source can depend on what it may read elsewhere, so a cached view belongs to its reader.
    const key = JSON.stringify([viewer, plugin.source, id])
    // A probe that fails is the same as no probe: reload.
    const probe = await plugin.probe?.(id, call.signal).catch(() => undefined)
    call.signal.throwIfAborted()
    const hit = this.cache.get(key)
    if (probe !== undefined && hit?.probe === probe) {
      this.cache.delete(key); this.cache.set(key, hit) // most recently used last
      return { records: hit.records, cached: true }
    }
    const records = await everyRecord(plugin, id, call)
    this.cache.delete(key)
    if (probe !== undefined) {
      this.cache.set(key, { probe, records })
      while (this.cache.size > CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!)
    }
    return { records, cached: false }
  }

  /**
   * Compare every source of the reader with what it read.
   * A source that cannot be read now (switched off, outside the allowed
   * directories, not granted, gone) is left out: nothing is pushed about it.
   *
   * With `provenance`, the records a carrier's records rest on are followed too: each record says which version (count and
   * prefix hash) of another object it took its basis from. That object is loaded here through the plugin's own checks (switch,
   * allowed directories) but without the reader's grant, only to count its records and fingerprint them; nothing of its content is
   * kept or shown. One that cannot be loaded counts as unchanged.
   * @param session - the reader's session, for the grant check.
   * @param messages - the reader's messages as {@link ledgerMessages} gives them, with any pending ones.
   */
  async observe(references: Registry, session: Session | undefined, ledger: Ledger, messages: readonly LedgerMessage[],
    signal: AbortSignal, cwd: string, options: WatchOptions = {}): Promise<Observation[]> {
    const base = { budget: WATCH_BUDGET, signal, cwd }
    const call: ReferenceCall = options.provenance ? { ...base, mayRead: mayReadFor(references, session, base) } : base
    const viewer = String(session?.id ?? '')
    const scope: BasisScope | undefined = options.provenance ? { references, session, ledger, reader: call, call: { ...base, mayRead: async () => true }, viewer: `basis:${viewer}`,
      readerViewer: viewer, objects: new Map(), told: toldOf(ledger) } : undefined
    const found: Observation[] = []
    for (const entry of ledger.sources) {
      signal.throwIfAborted()
      const plugin = references.plugin(entry.source)
      if (!plugin || isOwnLog(entry.source, entry.id, session)) continue
      try {
        // Only a grant counts. The plugin's "same working directory needs no @" shortcut scans directories, far too slow for every step.
        await references.assertPluginGranted(session, { ...plugin, ungated: undefined }, entry.id, call)
        const { records, cached } = await this.records(plugin, entry.id, call, viewer)
        const basis = scope ? await this.basisNow(scope, entry, records) : undefined
        found.push({ entry, plugin, cached, report: await reportOf(ledger, messages, plugin, entry.id, call, records, basis) })
      } catch (error) {
        signal.throwIfAborted()
        void error // unreadable now: say nothing about it
      }
    }
    return found
  }

  /** The objects behind the records of `entry` that the reader holds, where they moved on in a way that matters (see {@link behind}). */
  private async basisNow(scope: BasisScope, entry: SourceLedger, records: ReferenceRecords): Promise<BasisView> {
    const held = new Set(latestReads(entry).filter(read => !read.range).map(read => read.n))
    const carrier = sourceKey(entry.source, entry.id)
    const changed = new Map<number, BasisChange[]>()
    for (const item of records.items) {
      if (!held.has(item.n)) continue
      const rows = basisRows(item.provenance).filter(row => row.start === undefined && row.end === undefined)
      if (!rows.length) continue
      const moved = await this.behind(scope, rows, new Set([carrier]), 1)
      if (moved.length) changed.set(item.n, await Promise.all(moved.map(change => this.readable(scope, change))))
    }
    return { changed }
  }

  /**
   * Whether the objects `rows` came from moved on since the reader's pin of them, and so do the objects behind the records of those
   * that were used (down to {@link BASIS_DEPTH}; a cycle stops where it comes back). An object moved on in a way that matters
   * when a person added records after the pin, or a record that was used was rewritten or is gone. Assistant and tool records
   * added after the pin do not matter. An object that cannot be loaded says nothing.
   * @param path - the objects on the way here.
   */
  private async behind(scope: BasisScope, rows: readonly EmbeddedRecord[], path: ReadonlySet<string>, depth: number): Promise<BasisChange[]> {
    const groups = new Map<string, EmbeddedRecord[]>()
    for (const row of rows) {
      const key = sourceKey(row.source, row.id)
      if (!path.has(key)) groups.set(key, [...groups.get(key) ?? [], row])
    }
    const out: BasisChange[] = []
    for (const [key, used] of groups) {
      const object = await this.objectOf(scope, used[0]!.source, used[0]!.id)
      if (!object) continue
      const { source, id } = used[0]!
      // What the reader holds of it: the pin the carrier took, or the later one a push told the reader about.
      const pins = used.flatMap(row => row.pin ? [row.pin] : [])
      const took = pins.reduce<{ n: number; fp?: string } | undefined>((best, pin) => !best || pin.n > best.n ? pin : best, undefined)
      const told = scope.told.get(key)
      const later = told !== undefined && (took === undefined || told.n >= took.n)
      const baseline = later ? { n: told.n as number | undefined, fp: told.fp } : { n: took?.n, fp: took?.fp }
      const baseFp = new Map(later ? told.rows.map(row => [row.n, row.fp]) : [])
      const numbers = [...new Set(used.map(row => row.n))].sort((a, b) => a - b)
      const edited = numbers.filter(n => {
        const now = object.fps.get(n)
        return now === undefined || now !== (baseFp.get(n) ?? used.find(row => row.n === n)!.fp)
      })
      const people = baseline.n === undefined ? [] : object.items.filter(item => item.n > baseline.n! && item.human === true)
      const rewritten = baseline.n !== undefined && baseline.fp !== undefined && (object.count < baseline.n || prefixFp(object.list, baseline.n) !== baseline.fp)
      if (people.length || edited.length) {
        out.push({ source, id, from: baseline.n ?? object.count, to: object.count, toFp: prefixFp(object.list, object.count),
          added: people.map(item => ({ n: item.n, ...(item.role ? { role: item.role } : {}) })), ...(rewritten ? { rewritten: true } : {}),
          rows: numbers.flatMap(n => object.fps.has(n) ? [{ n, fp: object.fps.get(n)! }] : []) })
      }
      if (depth >= BASIS_DEPTH) continue
      const onward = numbers.flatMap(n => basisRows(object.items[n - 1]?.provenance).filter(row => row.start === undefined && row.end === undefined))
      if (onward.length) out.push(...await this.behind(scope, onward, new Set([...path, key]), depth + 1))
    }
    return out
  }

  /**
   * An object's records for counting and fingerprinting, or undefined when its own checks say no or it cannot be read.
   * The reader's grant is not asked: nothing of the content leaves this watcher.
   */
  private objectOf(scope: BasisScope, source: string, id: string): Promise<LoadedObject | undefined> {
    const key = sourceKey(source, id)
    let loaded = scope.objects.get(key)
    if (!loaded) {
      loaded = (async () => {
        const plugin = scope.references.plugin(source)
        if (!plugin || isOwnLog(source, id, scope.session)) return undefined
        try {
          const { records } = await this.records(plugin, id, scope.call, scope.viewer)
          const list = fullObservation(records).items
          return { items: records.items, list, fps: new Map(list.map(item => [item.n, item.fp])), count: records.items.length }
        } catch {
          scope.call.signal.throwIfAborted()
          return undefined
        }
      })()
      scope.objects.set(key, loaded)
    }
    return loaded
  }

  /**
   * Settle what the reader may see of a change: the object's cid and the words of the people who added records, only when the
   * reader may read the object itself (loaded then through its own view). Otherwise nothing of the object is kept.
   */
  private async readable(scope: BasisScope, change: BasisChange): Promise<BasisChange> {
    if (!await scope.reader.mayRead!(change.source, change.id)) return change
    const cid = cidsFor(scope.ledger, [change])[0]!
    const plugin = scope.references.plugin(change.source)
    const quotes: Array<{ n: number; role?: string; text: string }> = []
    if (plugin && change.added.length) {
      try {
        const { records } = await this.records(plugin, change.id, scope.reader, scope.readerViewer)
        for (const added of change.added) {
          const item = records.items[added.n - 1]
          if (item) quotes.push({ n: added.n, ...(item.role ? { role: item.role } : {}), text: item.text })
        }
      } catch { scope.reader.signal.throwIfAborted() }
    }
    return { ...change, cid, ...(quotes.length ? { quotes } : {}) }
  }
}

/** What one `observe` needs to follow the objects records rest on; each is loaded once. */
interface BasisScope {
  readonly references: Registry
  readonly session: Session | undefined
  readonly ledger: Ledger
  /** The reader's own call: what it may read. */
  readonly reader: ReferenceCall
  /** Plugin checks only: `mayRead` always says yes, for counting and fingerprinting. */
  readonly call: ReferenceCall
  readonly viewer: string
  readonly readerViewer: string
  readonly objects: Map<string, Promise<LoadedObject | undefined>>
  /** What the reader was already told about objects behind its sources, by object. */
  readonly told: ReadonlyMap<string, BasisTold>
}

/** An object loaded for counting: its records, their fingerprints in order and by number. */
interface LoadedObject {
  readonly items: ReferenceRecords['items']
  readonly list: ReadonlyArray<{ readonly n: number; readonly fp: string }>
  readonly fps: ReadonlyMap<number, string>
  readonly count: number
}

function toldOf(ledger: Ledger): Map<string, BasisTold> {
  const out = new Map<string, BasisTold>()
  for (const entry of ledger.sources) for (const row of entry.told ?? []) {
    const key = sourceKey(row.source, row.id), known = out.get(key)
    if (!known || row.n >= known.n) out.set(key, row)
  }
  return out
}

/** How deep the objects behind records are followed (carrier, what it rests on, and what that rests on). */
export const BASIS_DEPTH = 3

/** A fresh watcher. */
export function createWatcher(): Watcher { return new Watcher() }
