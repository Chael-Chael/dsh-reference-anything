import { randomUUID } from 'node:crypto'
import type { ChatProvider, SyncStateRecord } from '../store/spec.ts'
import type { ProviderConversationRow } from '../store/store.ts'
import { ConversationStore } from '../store/store.ts'
import { OpenCliError, OpenCliRunner } from '../opencli.ts'

export type SyncMode = 'incremental' | 'full'
export interface ProviderSyncProgress {
  provider: ChatProvider
  /** `partial` means the provider answered but its listing was not whole. */
  phase: 'listing' | 'syncing' | 'complete' | 'partial' | 'failed' | 'cancelled'
  completed: number
  total: number
  error?: string
  /** The failure was a missing or expired login, which only the user can fix. */
  signedOut?: boolean
}
export interface SyncJobStatus {
  jobId: string
  /** `partial` means some provider succeeded, but one failed or returned an incomplete listing. */
  status: 'running' | 'complete' | 'partial' | 'cancelled' | 'failed'
  providers: readonly ChatProvider[]
  provider?: ChatProvider
  completed: number
  total: number
  providerProgress: readonly ProviderSyncProgress[]
  error?: string
}

/** Knobs the background scheduler needs and the RPC surface deliberately does not expose. */
export interface SyncStartOptions {
  /**
   * Abort the job once it has run this long. Auto-sync sets one because its
   * own gate is {@link ConversationSyncManager.isRunning} — a job that hangs
   * forever would otherwise silently stop every later tick.
   */
  deadlineMs?: number
}

/** The slice of cordis's logger this manager uses, kept structural so tests need no context. */
export interface SyncLogger {
  info(message: string): void
  warn(message: string): void
}

interface SyncJob extends SyncJobStatus {
  controller: AbortController
  /**
   * True from `start()` until `run()` has fully unwound. Distinct from
   * `status`, which flips to `cancelled` the moment a cancel is requested —
   * workers and their queued store writes are still draining at that point,
   * and the delete guard must keep refusing until they are done.
   */
  active: boolean
  completedAt?: number
}

/** Shown to the user, and read back from the sync state to refuse an incremental watermark. */
const INCOMPLETE_LISTING = 'Conversation list incomplete, nothing was marked missing: '

/** How long a finished job stays visible to {@link ConversationSyncManager.status} before it is swept. */
const PRUNE_JOB_AFTER_MS = 10 * 60_000
/**
 * Minimum gap between durable progress writes. Under the JSON storage backend
 * every record write re-serializes and fsyncs the whole domain, so writing
 * once per conversation made progress reporting cost more than the sync.
 */
const PROGRESS_WRITE_INTERVAL_MS = 2_000
/** Least often revision GC runs; it walks every revision, and nothing expires in minutes. */
const COLLECT_INTERVAL_MS = 6 * 60 * 60_000
/** How stale a complete enumeration may get before incremental listing is refused. */
export const FULL_SCAN_INTERVAL_MS = 24 * 60 * 60_000
/** Slack subtracted from the incremental listing watermark, covering clock skew and in-flight edits. */
const LISTING_OVERLAP_MS = 10 * 60_000
/** First backoff step after a provider-level failure; doubles per consecutive failure. */
const BACKOFF_BASE_MS = 30 * 60_000
const BACKOFF_MAX_MS = 24 * 60 * 60_000
/** Conversation-level failures tolerated before the provider itself is called failed. */
const MIN_TOLERATED_FAILURES = 10
const FAILURE_TOLERANCE_RATIO = 0.25
export class ConversationSyncManager {
  private readonly jobs = new Map<string, SyncJob>()
  private lastCollectAt = 0

  constructor(
    readonly store: ConversationStore,
    readonly runnerFactory: () => OpenCliRunner,
    private readonly logger?: SyncLogger,
  ) {}

  start(providers: readonly ChatProvider[], mode: SyncMode, options: SyncStartOptions = {}): string {
    if (providers.length === 0) throw new Error('at least one provider is required')
    this.pruneFinishedJobs()
    const jobId = randomUUID()
    const job: SyncJob = {
      jobId, status: 'running', providers: [...new Set(providers)],
      completed: 0, total: 0,
      providerProgress: [...new Set(providers)].map(provider => ({ provider, phase: 'listing', completed: 0, total: 0 })),
      active: true, controller: new AbortController(),
    }
    this.jobs.set(jobId, job)
    void this.run(job, mode, options)
    return jobId
  }

  status(jobId: string): SyncJobStatus | undefined {
    const job = this.jobs.get(jobId)
    if (!job) return undefined
    const { controller: _controller, completedAt: _completedAt, active: _active, ...status } = job
    return { ...status, providerProgress: status.providerProgress.map(progress => ({ ...progress })) }
  }

  cancel(jobId: string): boolean {
    const job = this.jobs.get(jobId)
    if (!job || !job.active) return false
    job.controller.abort(new Error('sync cancelled'))
    return true
  }

  /**
   * Whether any job — manual or auto-sync-triggered — is still touching the
   * store. Stays true after a cancel until the workers have actually stopped,
   * so a delete cannot interleave with a revision commit that is still landing.
   */
  isRunning(): boolean {
    for (const job of this.jobs.values()) if (job.active) return true
    return false
  }

  /**
   * Providers auto-sync should attempt right now: ones that have completed a
   * scan under some account, minus any still inside a failure backoff window.
   * @returns the eligible providers, or an empty list when none are.
   */
  eligibleProviders(candidates: readonly ChatProvider[], now = Date.now()): ChatProvider[] {
    const proven = new Set<ChatProvider>()
    const blocked = new Map<ChatProvider, number>()
    for (const [, row] of this.store.syncStates.entries()) {
      if (row.lastCompleteScanAt) proven.add(row.provider)
      const until = Date.parse(row.nextEligibleAt || '')
      if (!Number.isNaN(until) && until > now) {
        blocked.set(row.provider, Math.max(blocked.get(row.provider) ?? 0, until))
      }
    }
    // Nothing has ever completed a scan: this is a first run (or a fresh
    // profile), and refusing every provider would mean auto-sync never
    // discovers which ones are usable.
    const pool = proven.size === 0 ? candidates : candidates.filter(provider => proven.has(provider))
    return pool.filter(provider => !blocked.has(provider))
  }

  private pruneFinishedJobs(): void {
    const cutoff = Date.now() - PRUNE_JOB_AFTER_MS
    for (const [jobId, job] of this.jobs) {
      if (job.completedAt !== undefined && job.completedAt < cutoff) this.jobs.delete(jobId)
    }
  }

  private async run(job: SyncJob, mode: SyncMode, options: SyncStartOptions): Promise<void> {
    const watchdog = options.deadlineMs === undefined ? undefined : setTimeout(() => {
      this.logger?.warn(`reference sync: job ${job.jobId} exceeded ${String(options.deadlineMs)}ms; aborting`)
      job.controller.abort(new Error('sync exceeded its deadline'))
    }, options.deadlineMs)
    const failures = new Map<ChatProvider, string>()
    let succeeded = 0
    try {
      const historyDays = this.store.settings.syncHistoryDays
      if (historyDays !== null) await this.store.removeOlderThan(historyDays)
      for (const provider of job.providers) {
        if (job.controller.signal.aborted) break
        const started = Date.now()
        try {
          const incomplete = await this.syncProvider(job, provider, mode, options)
          succeeded++
          if (incomplete) {
            failures.set(provider, incomplete)
            this.logger?.warn(`reference sync: ${provider}: ${incomplete}`)
          }
          this.logger?.info(`reference sync: ${provider} finished in ${String(Date.now() - started)}ms`)
        } catch (error) {
          // One provider must not decide the fate of the others: a single
          // logged-out account would otherwise permanently starve every
          // provider after it in this list.
          if (job.controller.signal.aborted) break
          failures.set(provider, describe(error))
          this.logger?.warn(`reference sync: ${provider} failed: ${describe(error)}`)
        }
      }
      const currentHistoryDays = this.store.settings.syncHistoryDays
      if (currentHistoryDays !== null) await this.store.removeOlderThan(currentHistoryDays)
      job.status = job.controller.signal.aborted ? 'cancelled'
        : failures.size === 0 ? 'complete'
          : succeeded === 0 ? 'failed' : 'partial'
      if (failures.size > 0) {
        job.error = [...failures].map(([provider, message]) => `${provider}: ${message}`).join('; ')
      }
      if (job.status === 'complete') await this.collect()
    } catch (error) {
      job.status = job.controller.signal.aborted ? 'cancelled' : 'failed'
      job.error = describe(error)
    } finally {
      if (job.controller.signal.aborted) {
        for (const progress of job.providerProgress) {
          if (progress.phase === 'listing' || progress.phase === 'syncing') progress.phase = 'cancelled'
        }
      }
      if (watchdog !== undefined) clearTimeout(watchdog)
      job.active = false
      job.completedAt = Date.now()
    }
  }

  /** Revision GC, rate-limited: it walks every revision and nothing expires in minutes. */
  private async collect(): Promise<void> {
    const now = Date.now()
    if (now - this.lastCollectAt < COLLECT_INTERVAL_MS) return
    this.lastCollectAt = now
    try {
      await this.store.collectExpired(now)
    } catch (error) {
      // The mirror is already correct; failing to reclaim an expired revision
      // is not a reason to report a completed sync as failed.
      this.logger?.warn(`reference sync: revision cleanup failed: ${describe(error)}`)
    }
  }

  /** @returns why the listing was incomplete, or `''` when the pass can be trusted. */
  private async syncProvider(
    job: SyncJob, provider: ChatProvider, mode: SyncMode, options: SyncStartOptions,
  ): Promise<string> {
    const runner = this.runnerFactory()
    const signal = job.controller.signal
    let accountScope = ''
    let progress: ProgressWriter | undefined
    try {
      const health = runner.hasToken?.(provider) ? undefined : await runner.health(signal)
      if (health?.extensionCompatible === false) {
        throw new OpenCliError('Browser extension is incompatible with OpenCLI; update the extension or plugin, then recheck setup', 'OPENCLI_CONFIGURATION')
      }
      signal.throwIfAborted()
      const sinceFor = (scope: string): string => this.listingSince(provider, scope, mode)
      let rows: ProviderConversationRow[]
      let since = ''
      let listingComplete = true
      let partial = false
      if (typeof runner.syncIndex === 'function') {
        // The first pass has no account scope yet, so use the newest known
        // scope for this provider only as a listing hint. The adapter returns
        // the authoritative scope together with the rows in the same tab.
        const knownScope = this.latestAccountScope(provider)
        const index = await retry(() => runner.syncIndex(provider, signal, sinceFor(knownScope), knownScope), signal)
        accountScope = index.accountScope
        this.store.setActiveAccountScope(provider, accountScope)
        rows = index.rows
        since = index.sinceApplied
        listingComplete = index.listingComplete !== false
        partial = index.partial === true
      } else {
        // Compatibility for injected runners and adapters predating
        // `sync-index`; production OpenCliRunner always takes the branch above.
        accountScope = await retry(() => runner.whoami(provider, signal), signal)
        this.store.setActiveAccountScope(provider, accountScope)
        since = sinceFor(accountScope)
        rows = await retry(() => runner.history(provider, signal, since), signal)
      }
      await this.store.syncStates.delete(`${provider}:pending`)
      // Incremental means incremental at both levels: list only recently
      // changed rows when a trustworthy watermark exists, then fetch detail
      // only for rows whose provider timestamp changed. Full always enumerates
      // and re-fetches everything, replacing each current local revision.
      const listedRows = rows
      const historySince = this.historySince()
      if (historySince) {
        const cutoff = Date.parse(historySince)
        rows = rows.filter(row => { const updatedAt = Date.parse(row.updatedAt); return Number.isNaN(updatedAt) || updatedAt >= cutoff })
      }
      const seen = new Set(listedRows.map(row => row.id))
      // Every provider passes here. An adapter that lost the provider's API
      // falls back to the page's sidebar and marks the result partial; it says
      // nothing about the chats it does not mention. Older adapters could drop
      // that mark, and a changed API can parse to an empty list.
      const incomplete = partial || listedRows.some(row => row.partial)
        || (listingComplete && since === '' && listedRows.length === 0 && this.expectsChats(provider, accountScope))
        ? `${INCOMPLETE_LISTING}the provider did not return every chat; sync again`
        : health?.adapterCompatible === false ? `${INCOMPLETE_LISTING}the conversation adapter is out of date; repair it in settings` : ''
      job.total += rows.length
      const providerProgress = this.providerProgress(job, provider)
      providerProgress.phase = 'syncing'
      providerProgress.total = rows.length
      progress = this.progressWriter(provider, accountScope, job, rows.length)
      // A complete listing settles every mark an earlier version may have got
      // wrong, whether or not the transcripts below can be read.
      const wholeListing = !incomplete && listingComplete && since === ''
      if (wholeListing) await this.store.clearRemoteMissing(provider, accountScope, seen)
      await progress.save('running', { marksVerified: wholeListing })

      const tolerated = Math.max(MIN_TOLERATED_FAILURES, Math.floor(rows.length * FAILURE_TOLERANCE_RATIO))
      const failures: string[] = []
      let fatal: unknown
      let next = 0
      const concurrency = Math.max(1, Math.min(8, this.store.settings.detailConcurrency))
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (next < rows.length && !signal.aborted && fatal === undefined) {
          const row = rows[next++] as ProviderConversationRow
          try {
            await this.syncConversation(runner, provider, accountScope, row, mode === 'full', signal)
            progress?.advance()
            await progress?.tick()
          } catch (error) {
            if (signal.aborted) return
            // A broken account or adapter is not going to fix itself on the
            // next row, so it stops the provider outright. One conversation
            // the provider cannot render is just one conversation.
            if (isFatal(error)) { fatal = error; return }
            failures.push(`${row.id}: ${describe(error)}`)
            if (failures.length > tolerated) {
              fatal = new Error(`${String(failures.length)} conversations failed; ${summarize(failures)}`)
              return
            }
          }
        }
      }))
      if (fatal !== undefined) throw fatal
      if (signal.aborted) throw signal.reason

      // Retiring rows the provider no longer lists needs the complete set of
      // its ids. An incremental listing does not have one, and neither does a
      // pass that could not read every conversation.
      const enumerated = wholeListing && failures.length === 0
      if (enumerated) await this.store.markRemoteMissing(provider, accountScope, seen)
      await progress.save('idle', {
        cursor: listedRows.at(-1)?.cursor ?? '',
        complete: enumerated,
        ...(incomplete || failures.length > 0 ? { error: [incomplete, failures.length > 0
          ? `${String(failures.length)} conversations failed; ${summarize(failures)}` : ''].filter(Boolean).join('; ') } : {}),
      })
      providerProgress.phase = incomplete ? 'partial' : 'complete'
      if (incomplete) providerProgress.error = incomplete
      return incomplete
    } catch (error) {
      const cancelled = signal.aborted
      const providerProgress = this.providerProgress(job, provider)
      providerProgress.phase = cancelled ? 'cancelled' : 'failed'
      providerProgress.error = describe(error)
      if (error instanceof OpenCliError && error.code === 'PROVIDER_NOT_LOGGED_IN') providerProgress.signedOut = true
      await this.saveSyncState(
        provider, accountScope, cancelled ? 'cancelled' : 'failed',
        { completed: progress?.completed ?? 0, total: progress?.total ?? 0 },
        { error: describe(error), ...(cancelled ? {} : { failure: true }) },
      )
      throw error
    }
  }

  /**
   * Mirror one conversation.
   *
   * The provider's `updatedAt` is the only pre-fetch change signal there is
   * ({@link ConversationStore.needsDetail}), so it may only be persisted once
   * the transcript it describes has actually landed. Writing it first — as
   * this used to — left a conversation whose detail fetch failed looking
   * up-to-date forever, pinned to a stale revision until someone ran a full
   * rescan by hand.
   */
  private async syncConversation(
    runner: OpenCliRunner, provider: ChatProvider, accountScope: string,
    row: ProviderConversationRow, full: boolean, signal: AbortSignal,
  ): Promise<void> {
    if (this.store.settings.historyMode === 'metadata-only') {
      await this.store.putConversation(row, accountScope)
      return
    }
    const key = ConversationStore.conversationKey(provider, accountScope, row.id)
    const known = this.store.conversations.get(key)
    if (!this.store.needsDetail(key, row, full)) {
      // Metadata refresh only, and `putConversation` skips the write entirely
      // when nothing actually differs.
      await this.store.putConversation(row, accountScope)
      return
    }
    // A conversation with no row yet has no watermark to corrupt, and
    // `commitRevision` needs the row to exist.
    if (!known) await this.store.putConversation(row, accountScope)
    // Being listed is the proof that it exists; its transcript may still fail to load.
    else if (known.remoteMissing) await this.store.conversations.put(key, { ...known, remoteMissing: false })
    const detail = await retry(() => runner.detail(provider, row.id, signal, accountScope), signal)
    await this.store.commitRevision(key, detail, row)
  }

  /**
   * Watermark for an incremental listing, or `''` to demand a full one.
   * @returns an ISO instant the adapter may page back to, exclusive of slack.
   */
  private listingSince(provider: ChatProvider, accountScope: string, mode: SyncMode): string {
    const historySince = this.historySince()
    if (mode === 'full') return historySince
    const state = this.store.syncStates.get(`${provider}:${accountScope}`)
    const lastComplete = Date.parse(state?.lastCompleteScanAt ?? '')
    const lastSync = Date.parse(state?.lastSyncAt ?? '')
    if (Number.isNaN(lastComplete) || Number.isNaN(lastSync)) return historySince
    // That scan was made by a version that took partial listings for complete ones.
    if (!this.store.marksTrusted(provider, accountScope)) return historySince
    // The last pass did not see everything up to its own timestamp.
    if (state?.error.startsWith(INCOMPLETE_LISTING)) return historySince
    if (Date.now() - lastComplete >= FULL_SCAN_INTERVAL_MS) return historySince
    const incrementalSince = new Date(lastSync - LISTING_OVERLAP_MS).toISOString()
    return historySince > incrementalSince ? historySince : incrementalSince
  }

  /** Whether the mirror holds chats of this account that no trusted scan has found missing. */
  private expectsChats(provider: ChatProvider, accountScope: string): boolean {
    const trusted = this.store.marksTrusted(provider, accountScope)
    for (const [, row] of this.store.conversations.entries()) {
      if (row.provider === provider && row.accountScope === accountScope && !(row.remoteMissing && trusted)) return true
    }
    return false
  }

  private historySince(): string {
    const days = this.store.settings.syncHistoryDays
    return days === null ? '' : new Date(Date.now() - days * 24 * 60 * 60_000).toISOString()
  }

  private progressWriter(
    provider: ChatProvider, accountScope: string, job: SyncJob, total: number,
  ): ProgressWriter {
    let completed = 0
    let lastWriteAt = 0
    const save = async (status: SyncStateRecord['status'], patch: SyncStatePatch = {}): Promise<void> => {
      // Stamped before the await so two workers cannot both pass `tick`'s gate.
      lastWriteAt = Date.now()
      await this.saveSyncState(provider, accountScope, status, { completed, total }, patch)
    }
    return {
      get completed() { return completed },
      get total() { return total },
      advance: (): void => {
        completed++
        job.completed++
        this.providerProgress(job, provider).completed = completed
      },
      save,
      async tick(): Promise<void> {
        if (Date.now() - lastWriteAt < PROGRESS_WRITE_INTERVAL_MS) return
        await save('running')
      },
    }
  }

  /** Newest durable account scope for a provider, used only as an incremental listing hint. */
  private latestAccountScope(provider: ChatProvider): string {
    let scope = ''
    let newest = 0
    for (const [, state] of this.store.syncStates.entries()) {
      if (state.provider !== provider || !state.accountScope) continue
      const at = Date.parse(state.lastSyncAt || '')
      if (!Number.isNaN(at) && at >= newest) { newest = at; scope = state.accountScope }
    }
    return scope
  }

  private providerProgress(job: SyncJob, provider: ChatProvider): ProviderSyncProgress {
    const progress = job.providerProgress.find(row => row.provider === provider)
    if (!progress) throw new Error(`missing sync progress for ${provider}`)
    return progress
  }

  private async saveSyncState(
    provider: ChatProvider, accountScope: string, status: SyncStateRecord['status'],
    counts: { completed: number; total: number }, patch: SyncStatePatch = {},
  ): Promise<void> {
    const now = Date.now()
    const stamp = new Date(now).toISOString()
    const key = `${provider}:${accountScope || 'pending'}`
    const prior = this.store.syncStates.get(key)
    const consecutiveFailures = patch.failure === true ? (prior?.consecutiveFailures ?? 0) + 1
      : status === 'idle' ? 0 : prior?.consecutiveFailures ?? 0
    await this.store.syncStates.put(key, {
      provider, profile: this.store.settings.profile, accountScope,
      // `put` replaces the whole record, so a failed attempt would otherwise
      // erase the watermark a successful one left behind.
      cursor: patch.cursor ?? prior?.cursor ?? '',
      status, lastSyncAt: stamp,
      lastCompleteScanAt: patch.complete === true ? stamp : prior?.lastCompleteScanAt || '',
      error: patch.error ?? '',
      completed: counts.completed, total: counts.total,
      consecutiveFailures,
      nextEligibleAt: patch.failure === true
        ? new Date(now + backoffMs(consecutiveFailures)).toISOString()
        : '',
      ...(patch.marksVerified ? { marksVerifiedAt: stamp } : prior?.marksVerifiedAt ? { marksVerifiedAt: prior.marksVerifiedAt } : {}),
    })
  }
}

interface ProgressWriter {
  readonly completed: number
  readonly total: number
  advance(): void
  save(status: SyncStateRecord['status'], patch?: SyncStatePatch): Promise<void>
  tick(): Promise<void>
}

interface SyncStatePatch {
  cursor?: string
  complete?: boolean
  /** The listing was complete and its chats are unmarked, so the marks left can be trusted. */
  marksVerified?: boolean
  error?: string
  /** Count this attempt as a provider-level failure and extend its backoff. */
  failure?: boolean
}

/** Backoff after `n` consecutive provider failures: 30m, 1h, 2h… capped at a day. */
export function backoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (consecutiveFailures - 1))
}

async function retry<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
  let delay = 500
  for (let attempt = 0; ; attempt++) {
    try { return await operation() } catch (error) {
      if (signal.aborted || attempt >= 4 || !isRetryable(error)) throw error
      await new Promise<void>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const onAbort = (): void => { clearTimeout(timer); reject(signal.reason) }
        // Removed on the normal path too: one long job shares a single signal
        // across every provider and worker, so listeners left behind by
        // resolved sleeps accumulate for its whole lifetime.
        timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, delay)
        signal.addEventListener('abort', onAbort, { once: true })
      })
      delay = Math.min(delay * 2, 8_000)
    }
  }
}

function isRetryable(error: unknown): boolean {
  return error instanceof OpenCliError && (error.code === 'OPENCLI_FAILED' || error.code === 'PROVIDER_TIMEOUT')
}

/** Failures that describe the provider or its adapter, not one conversation. */
function isFatal(error: unknown): boolean {
  return error instanceof OpenCliError && (error.code === 'OPENCLI_CONFIGURATION'
    || error.code === 'PROVIDER_NOT_LOGGED_IN' || error.code === 'PROVIDER_ACCOUNT_MISMATCH'
    || error.code === 'PROVIDER_RATE_LIMIT' || error.code === 'EXTENSION_NOT_CONNECTED')
}

function summarize(failures: readonly string[]): string {
  const head = failures.slice(0, 3).join('; ')
  return failures.length > 3 ? `${head}; …` : head
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export { OpenCliRunner } from '../opencli.ts'
export type { ChatProvider } from '../store/spec.ts'
