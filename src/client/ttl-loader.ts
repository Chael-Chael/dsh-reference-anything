/**
 * One shared in-flight or recent answer for a slow-changing Remote fact, so a
 * per-keystroke caller does not pay a round trip each time. A failed load is
 * not remembered; the next call retries.
 */
export interface TtlLoader<V> {
  get(): Promise<V>
  /** Record a value learned elsewhere (for example the result of an upgrade). */
  set(value: V): void
  clear(): void
}

export function createTtlLoader<V>(load: () => Promise<V>, ttlMs: number, clock: () => number = Date.now): TtlLoader<V> {
  let entry: { at: number; value: Promise<V> } | undefined
  return {
    get() {
      const at = clock()
      if (entry !== undefined && at - entry.at < ttlMs) return entry.value
      const value = load()
      const current = { at, value }
      entry = current
      value.catch(() => { if (entry === current) entry = undefined })
      return value
    },
    set(value) { entry = { at: clock(), value: Promise.resolve(value) } },
    clear() { entry = undefined },
  }
}
