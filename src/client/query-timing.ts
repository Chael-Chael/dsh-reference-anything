/**
 * Opt-in timing for `@` menu queries, so a slow group can be attributed to
 * debounce, Remote round trip, or the group's own projection before anything
 * is optimized. Off by default; turn on in the browser console with
 * `localStorage.setItem('reference-anything:perf', '1')` and reload.
 * Host-side compute is logged separately when the Host runs with
 * `REFERENCE_ANYTHING_PERF=1` (see `src/query-timing.ts`).
 */
export const QUERY_TIMING_FLAG = 'reference-anything:perf'

export interface QueryTiming {
  readonly source: string
  readonly query: string
  /** Time spent waiting for typing to pause. */
  readonly debounceMs?: number
  /** Remote round trip including Host compute. */
  readonly fetchMs?: number
  /** Whole `candidates()` call of the group, as the menu experiences it. */
  readonly totalMs?: number
  readonly rows: number
  readonly aborted: boolean
}

type Sink = (timing: QueryTiming) => void
let sink: Sink | undefined

/** Tests and tooling may route timings elsewhere; `undefined` restores the default. */
export function setQueryTimingSink(next: Sink | undefined): void { sink = next }

export function queryTimingEnabled(): boolean {
  if (sink !== undefined) return true
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(QUERY_TIMING_FLAG) === '1' } catch { return false }
}

export function reportQueryTiming(timing: QueryTiming): void {
  if (sink !== undefined) return sink(timing)
  console.debug('[reference-anything:perf]', timing)
}

export const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now())
