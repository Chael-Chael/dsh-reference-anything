import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { AgentScanCache } from './agent-scan-cache.ts'
import { discoverySchema } from './chat-import-discovery.ts'
import type { ScanProbeRow, ScanSnapshotStore } from './agent-scan-snapshots.ts'
import { hostQueryPhases } from './query-timing.ts'

type Input = { format: string; path?: string; query?: string }
type Snapshot = ReturnType<typeof discoverySchema.parse>

/** Longest one scan request may take before the worker is presumed stuck. */
const SCAN_TIMEOUT_MS = 120_000

/** Keep SQLite and large export scans outside the DSH event loop. */
export class LocalConversationScanner {
  private worker?: ChildProcess
  private sequence = 0
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout>; key?: string }>()
  private cache = new AgentScanCache(30_000, true)
  private snapshots?: ScanSnapshotStore
  /** Scan roots whose saved probe rows the current worker already received. */
  private seeded = new Set<string>()

  /** Persist each fresh scan and answer a cold first query from the last one (stale, refreshed behind it). */
  usePersistence(snapshots: ScanSnapshotStore | undefined): void { this.snapshots = snapshots }

  async scanDiscover(input: Input, signal = new AbortController().signal): Promise<Snapshot> {
    const key = JSON.stringify([input.format, input.path])
    const snapshots = this.snapshots
    if (snapshots && !this.cache.has(this, '', key)) {
      const saved = snapshots.load(key)
      if (saved) this.cache.seed(this, '', key, saved)
    }
    const result = await this.cache.read(this, '', key, () => this.timedScan(key, input).then((value) => {
      // Persistence is best effort: a failed write only costs the next cold start.
      const parsed = discoverySchema.safeParse(value)
      if (snapshots && parsed.success) void snapshots.save(key, parsed.data).catch(() => {})
      return value
    }), signal)
    const query = input.query?.trim().toLowerCase()
    return query ? { ...result, sessions: result.sessions.filter(row => [row.title, row.project, row.sourcePath].some(s => s?.toLowerCase().includes(query))) } : result
  }

  /** One worker scan; with `REFERENCE_ANYTHING_PERF=1` its duration goes to stderr. */
  private async timedScan(key: string, input: Input): Promise<unknown> {
    const phase = hostQueryPhases(`scan-worker ${key}`)
    const value = await this.scan(key, input)
    phase.mark('scan')
    phase.done()
    return value
  }

  private scan(key: string, input: Input): Promise<unknown> {
    if (!this.worker) {
      const worker = this.worker = spawn(process.execPath, ['--max-old-space-size=512', fileURLToPath(new URL('../vendor/chat-import-reader/scan-worker.mjs', import.meta.url))], {
        windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      })
      worker.on('message', (message: { id: number; result?: unknown; error?: string; probes?: ScanProbeRow[] }) => {
        const request = this.pending.get(message.id)
        if (!request) return
        // Best effort, like the snapshots: a failed write only costs the next restart's rescan.
        if (message.probes && request.key) void this.snapshots?.saveProbes?.(request.key, message.probes).catch(() => {})
        clearTimeout(request.timer)
        this.pending.delete(message.id)
        if (message.error) request.reject(new Error(message.error))
        else request.resolve(message.result)
      })
      worker.on('error', error => this.dispose(error))
      worker.on('exit', code => this.dispose(new Error(`Conversation scanner exited (${code})`)))
      worker.unref()
      worker.channel?.unref()
    }
    return new Promise((resolve, reject) => {
      const id = ++this.sequence
      // Generous: a cold scan of a large compressed corpus legitimately takes tens of
      // seconds, and same-format requests queue behind each other in the worker.
      const timer = setTimeout(() => this.dispose(new Error('Conversation scan timed out')), SCAN_TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer, key })
      // A fresh worker gets each root's saved probes once, with that root's first request.
      let seed: readonly ScanProbeRow[] | undefined
      if (!this.seeded.has(key)) {
        try { seed = this.snapshots?.loadProbes?.(key) } catch { seed = undefined }
        if (this.snapshots?.loadProbes) this.seeded.add(key)
      }
      this.worker!.send({ id, key, input, ...(seed ? { seed } : {}) }, error => { if (error) this.dispose(error) })
    })
  }

  dispose(error = new Error('Conversation scanner stopped')) {
    this.worker?.removeAllListeners()
    this.worker?.kill()
    this.worker = undefined
    this.seeded.clear()
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error) }
    this.pending.clear()
  }
}
