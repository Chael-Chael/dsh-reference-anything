import { discoverySchema } from './chat-import-discovery.ts'
import type { z } from 'zod'

type Snapshot = z.infer<typeof discoverySchema>
type Entry = { value?: Snapshot; expires: number; pending?: Promise<Snapshot> }

/** Short-lived metadata only; readers still open the original transcript. */
export class AgentScanCache {
  /**
   * @param ttl - how long a snapshot counts as fresh.
   * @param staleWhileRevalidate - once a snapshot has expired, answer with it
   *   at once and refresh in the background, so the `@` menu never waits on a
   *   rescan after a pause in typing. Readers still open the original file.
   */
  constructor(private readonly ttl = 2_000, private readonly staleWhileRevalidate = false) {}
  private entries = new Map<string, Entry>()
  private owner: unknown
  private policy = ''

  /**
   * Offer an already-expired snapshot (for example one persisted by a previous
   * run). With stale-while-revalidate the next read answers with it and
   * rescans behind it; an entry that already has a value is left alone.
   */
  seed(owner: unknown, policy: string, key: string, value: unknown): void {
    const entry = this.entryFor(owner, policy, key)
    if (entry.value !== undefined) return
    const parsed = discoverySchema.safeParse(value)
    if (parsed.success) { entry.value = parsed.data; entry.expires = 0 }
  }

  /** Whether `key` holds any snapshot for this owner and policy. */
  has(owner: unknown, policy: string, key: string): boolean {
    return owner === this.owner && policy === this.policy && this.entries.get(key)?.value !== undefined
  }

  private entryFor(owner: unknown, policy: string, key: string): Entry {
    if (owner !== this.owner || policy !== this.policy) {
      this.entries.clear()
      this.owner = owner
      this.policy = policy
    }
    let entry = this.entries.get(key)
    if (!entry) {
      if (this.entries.size >= 128) this.entries.delete(this.entries.keys().next().value!)
      entry = { expires: 0 }
      this.entries.set(key, entry)
    }
    return entry
  }

  async read(owner: unknown, policy: string, key: string, scan: () => Promise<unknown>, signal: AbortSignal): Promise<Snapshot> {
    signal.throwIfAborted()
    const entry = this.entryFor(owner, policy, key)
    if (entry.value && entry.expires > Date.now()) return entry.value
    const current = entry
    current.pending ??= Promise.resolve().then(scan).then(value => {
      const parsed = discoverySchema.parse(value)
      current.value = parsed
      current.expires = Date.now() + this.ttl
      return parsed
    }).finally(() => { current.pending = undefined })
    if (this.staleWhileRevalidate && current.value) {
      // A failed refresh keeps the stale snapshot; the next read retries.
      current.pending.catch(() => {})
      return current.value
    }
    // Cancelling one picker request must not cancel another caller's shared scan.
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      current.pending!.then(value => { if (!signal.aborted) resolve(value) }, reject)
        .finally(() => signal.removeEventListener('abort', abort))
    })
  }
}
