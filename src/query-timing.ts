/**
 * Host half of the opt-in `@` query timing (client half: `client/query-timing.ts`).
 * Enabled with the environment variable `REFERENCE_ANYTHING_PERF=1`; writes the
 * Host compute of each picker search to the Host's stderr (the DSH logger's
 * info level is not persisted), so it can be subtracted from the client's
 * measured round trip.
 */
export function hostQueryTimingEnabled(): boolean {
  return typeof process !== 'undefined' && process.env.REFERENCE_ANYTHING_PERF === '1'
}

type Sink = (line: string) => void
const stderrSink: Sink = line => { process.stderr.write(`${line}\n`) }

export async function timeHostQuery<T extends { length: number }>(
  source: string,
  query: string,
  run: () => Promise<T> | T,
  sink: Sink = stderrSink,
): Promise<T> {
  if (!hostQueryTimingEnabled()) return run()
  const start = performance.now()
  let rows = -1
  try {
    const value = await run()
    rows = value.length
    return value
  } finally {
    sink(`[reference-anything:perf] host ${source} query=${JSON.stringify(query)} computeMs=${(performance.now() - start).toFixed(1)} rows=${rows}`)
  }
}

/**
 * Phase marks inside one Host query, logged as `phase=ms` pairs when timing is
 * on; a no-op otherwise.
 */
export function hostQueryPhases(label: string, sink: Sink = stderrSink): { mark(phase: string): void; done(extra?: string): void } {
  if (!hostQueryTimingEnabled()) return { mark() {}, done() {} }
  let last = performance.now()
  const phases: string[] = []
  return {
    mark(phase) { const at = performance.now(); phases.push(`${phase}=${(at - last).toFixed(1)}`); last = at },
    done(extra) { sink(`[reference-anything:perf] host ${label} ${phases.join(' ')}${extra ? ` ${extra}` : ''}`) },
  }
}
