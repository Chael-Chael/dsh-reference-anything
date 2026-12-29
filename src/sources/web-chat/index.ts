import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ConversationAttachment, ConversationItem, ReferenceSnapshot, ReferenceSource, ReferenceSummary, ReferenceWindow } from '../../types.ts'
import type { ChatProvider, SettingsRecord } from '../../store/spec.ts'
import { providerSchema, referenceAnythingDomainSpec, settingsRecordSchema } from '../../store/spec.ts'
import { ConversationStore, type MatchedVia } from '../../store/store.ts'
import { ConversationSyncManager } from '../../sync/index.ts'
import { OpenCliError, OpenCliRunner, discoverOpenCli, installOpenCli as installOpenCliPackage, type OpenCliDiscovery } from '../../opencli.ts'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { isTokenProvider, readToken, tokenEntry, createWebChatClient, type TokenProvider } from '../../web-chat-token.ts'
import type { ProviderTurnRow } from '../../store/store.ts'
import { ReferenceAnythingError } from '../../errors.ts'
import { untouchedRecord } from '../../onboarding.ts'
import { parseProviderQuery } from '../../search.ts'
import { validateDownloadDirectory } from '../../download-directory.ts'
import type {} from '../../index.ts'
import { mountRemote } from '../../remote-mount.ts'
import { WEB_CHAT_TYPERT_MANIFEST } from '../../typert.ts'
import { WebChatRemote } from './remote.ts'
import { webReferencePlugin } from './document.ts'

/** Conversations one `@` menu catalog carries; past this the menu searches on the Host. */
const CONVERSATION_CATALOG_MAX = 5000

export { parseProviderQuery }

export const name = 'reference-web-chat'
export const inject = ['references', 'storageDomain']

/** Window a catch-up pass waits in after arming, so it misses the startup rush. */
const CATCH_UP_MIN_MS = 30_000
const CATCH_UP_MAX_MS = 90_000

export interface Config {
  timeoutMs?: number
  maxStdoutBytes?: number
}
export const Config: z<Config> = z.object({
  timeoutMs: z.number().step(1).min(1_000).default(60_000),
  maxStdoutBytes: z.number().step(1).min(65_536).default(32 * 1024 * 1024),
})

declare module '@deepseek-ai/cordis' {
  interface Context { referenceChatHistory: WebChatHistoryService }
}

/** The stored facts about one mirrored conversation, shared by both list surfaces. */
export interface ConversationRow {
  uriId: string
  provider: ChatProvider
  title: string
  url: string
  updatedAt: string
  turnCount: number
  partial: boolean
  syncedAt: string
}
const PROVIDERS: ChatProvider[] = ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi', 'qwen', 'qianwen', 'doubao']

/** One ranked hit from the mention/search surface. */
export interface ConversationSearchResult extends ConversationRow {
  /** How this row was found, so the mention menu can say why it matched. */
  matchedVia: MatchedVia
  /** Excerpt around a body hit. UI-only — never part of what the model reads. */
  snippet?: string
}

/** One row in the management list — unranked, but carrying whether the provider still lists it. */
export interface ManagedConversation extends ConversationRow {
  remoteMissing: boolean
}

export type { ProviderSyncState } from '../../store/store.ts'

export default class WebChatHistoryService extends Service implements ReferenceSource {
  static inject = inject
  static Config = Config
  readonly id = 'web-chat'
  /** Mirrored browser chats are outside the task's workspace: read only what the user named. */
  readonly requiresGrant = true
  private storeValue?: ConversationStore
  private syncValue?: ConversationSyncManager
  private autoSyncInterval?: ReturnType<typeof setInterval>
  private autoSyncCatchUp?: ReturnType<typeof setTimeout>
  private settingsUpdateQueue: Promise<void> = Promise.resolve()
  private tokenMutation = false
  private readonly tokenControllers = new Map<string, AbortController>()
  private validateDownloadDirectoryValue = validateDownloadDirectory

  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'referenceChatHistory')
  }

  /** The user's cap on turns per model read. */

  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(referenceAnythingDomainSpec)
    this.ctx.effect(() => () => domain.close(), 'reference-web-chat.domainClose')
    this.storeValue = new ConversationStore(domain)
    // The schema default also applies to installations created before modes
    // existed. Enforce that default immediately so legacy mirrored bodies do
    // not survive silently under a metadata-only setting.
    if (this.store.settings.historyMode === 'metadata-only') {
      await this.store.setSettings(this.store.settings)
      await this.store.clearMirrorContent()
    }
    if (this.store.settings.syncHistoryDays !== null) {
      await this.store.removeOlderThan(this.store.settings.syncHistoryDays)
    }
    // Sources now own their own settings. The record saved before that split
    // lives here; hand it to the core once so other sources can migrate.
    await this.ctx.references.publishLegacySettings(this.store.settings as unknown as Record<string, unknown>)
    this.syncValue = new ConversationSyncManager(this.storeValue, () => this.runner(), this.ctx.logger)
    await this.store.collectExpired()
    this.ctx.references.registerSource(this)
    // The shared reference_* tools and send-time previews read web chats through this source.
    this.ctx.references.registerPlugin(webReferencePlugin(this))
    mountRemote(this.ctx, scope => new WebChatRemote(scope), WEB_CHAT_TYPERT_MANIFEST)
    this.ctx.effect(() => () => { this.clearAutoSync() }, 'reference-web-chat.autoSyncCleanup')
    this.armAutoSync()
  }

  get store(): ConversationStore {
    if (!this.storeValue) throw new Error('Web chat history service is not initialized')
    return this.storeValue
  }
  get sync(): ConversationSyncManager {
    if (!this.syncValue) throw new Error('Web chat history service is not initialized')
    return this.syncValue
  }

  async available(): Promise<boolean> { return this.storeValue !== undefined }

  /** Providers the user has switched on; the others are neither listed nor read. */
  providerEnabled(provider: ChatProvider): boolean {
    return this.store.settings.enabledProviders.includes(provider)
  }

  /** List from the store, dropping switched-off providers without shrinking the page. */
  listEnabled(query: string, provider: ChatProvider | undefined, limit: number) {
    if (provider !== undefined && !this.providerEnabled(provider)) return []
    const allOn = PROVIDERS.every(item => this.providerEnabled(item))
    const rows = this.store.list(query, provider, allOn ? limit : Math.min(1000, limit * PROVIDERS.length))
    return (allOn ? rows : rows.filter(({ row }) => this.providerEnabled(row.provider))).slice(0, limit)
  }

  async list(query: string, limit: number): Promise<ReferenceSummary[]> {
    const parsed = parseProviderQuery(query)
    // No excerpt here: this surface feeds the model, and mirrored conversation
    // text may only reach it inside `reference_read`'s untrusted-data envelope.
    return this.listEnabled(parsed.query, parsed.provider, limit).map(({ key, row }) => ({
      ref: { source: this.id, id: key }, label: row.title, origin: row.url,
      updatedAt: timestamp(row.updatedAt), provider: row.provider,
      messageCount: row.messageCount, partial: row.partial, syncedAt: timestamp(row.syncedAt),
    }))
  }

  async read(ref: { source: string; id: string }, window: ReferenceWindow, signal?: AbortSignal): Promise<ReferenceSnapshot> {
    if (ref.source !== this.id) throw new Error(`web-chat cannot read source ${ref.source}`)
    const provider = this.store.conversations.get(ref.id)?.provider
    if (provider !== undefined && !this.providerEnabled(provider)) {
      throw new ReferenceAnythingError(`${provider} conversations are switched off in Reference Anything settings`, 'SOURCE_DISABLED')
    }
    if (this.store.settings.historyMode === 'metadata-only') return this.readRemote(ref.id, window, signal)
    return this.store.read(ref.id, window)
  }

  private async readRemote(conversationKey: string, window: ReferenceWindow, signal?: AbortSignal): Promise<ReferenceSnapshot> {
    const conversation = this.store.conversations.get(conversationKey)
    if (!conversation || conversation.remoteMissing) {
      throw new ReferenceAnythingError(
        'conversation is missing from the local active-account index; ask the user to sync its provider and reselect it from the refreshed @ list, then retry',
        'REFERENCE_NOT_FOUND',
      )
    }
    let end: number | undefined = window.before
    if (window.cursor !== undefined) end = decodeLiveCursor(window.cursor, conversationKey)
    const rows = await this.liveDetail(conversation, signal)
    return this.liveSnapshot(conversationKey, conversation, projectRemoteTurns(rows, this.store.settings.includeThinking), end, window, rows)
  }

  /**
   * Fetch one conversation's current turns from its provider, token first.
   * Errors are already translated into model-facing reference errors.
   */
  async liveDetail(conversation: { provider: ChatProvider; externalId: string; accountScope: string }, signal?: AbortSignal): Promise<ProviderTurnRow[]> {
    try {
      if (!this.hasToken(conversation.provider)) await this.ensureBrowser(signal)
      return await this.runner().detail(conversation.provider, conversation.externalId, signal, conversation.accountScope)
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (error instanceof OpenCliError && error.code === 'PROVIDER_ACCOUNT_MISMATCH') {
        throw new ReferenceAnythingError(
          `conversation belongs to a different logged-in ${conversation.provider} account; ask the user to sync ${conversation.provider} and reselect it from the refreshed @ list, then retry`,
          'REFERENCE_ACCOUNT_MISMATCH',
          { cause: error },
        )
      }
      throw new ReferenceAnythingError(
        this.hasToken(conversation.provider)
          ? `could not fetch the conversation from ${conversation.provider}; ask the user to unlock the system keyring or reconnect this account, sync it, and retry`
          : `could not fetch the conversation from ${conversation.provider}; ask the user to confirm the browser connection and login, sync ${conversation.provider}, and then retry`,
        'REFERENCE_READ_FAILED',
        { cause: error },
      )
    }
  }

  private liveSnapshot(conversationKey: string, conversation: NonNullable<ReturnType<ConversationStore['conversations']['get']>>, turns: ReturnType<typeof projectRemoteTurns>, end: number | undefined, window: ReferenceWindow, rows: readonly ProviderTurnRow[] = []): ReferenceSnapshot {
    const boundedEnd = Math.max(0, Math.min(end ?? turns.length, turns.length))
    const start = Math.max(0, boundedEnd - Math.max(1, Math.trunc(window.limit)))
    const nextCursor = start > 0 ? encodeLiveCursor(conversationKey, start) : undefined
    return {
      ref: { source: this.id, id: conversationKey }, label: conversation.title, origin: conversation.url,
      updatedAt: timestamp(conversation.updatedAt), provider: conversation.provider,
      partial: conversation.partial || rows.some(row => row.partial), capturedAt: Date.now(),
      body: {
        kind: 'conversation', items: turns.slice(start, boundedEnd), startIndex: start,
        totalTurns: turns.length, hasOlder: start > 0, ...(nextCursor ? { nextCursor } : {}),
      },
    }
  }

  async search(query: string, provider: ChatProvider | undefined, limit: number, signal?: AbortSignal, contentBelow?: number): Promise<ConversationSearchResult[]> {
    signal?.throwIfAborted()
    const parsed = parseProviderQuery(query)
    const scoped = provider ?? parsed.provider
    const bounded = Math.max(1, Math.min(100, limit))
    if (scoped !== undefined && !this.providerEnabled(scoped)) return []
    const allOn = PROVIDERS.every(item => this.providerEnabled(item))
    const rows = await this.store.listYielding(parsed.query, scoped, allOn ? bounded : Math.min(1000, bounded * PROVIDERS.length), {
      ...(contentBelow === undefined ? {} : { contentBelow }), ...(signal ? { signal } : {}),
    })
    return (allOn ? rows : rows.filter(({ row }) => this.providerEnabled(row.provider))).slice(0, bounded)
      .map(({ key, row, via, snippet }) => ({
        uriId: key, provider: row.provider, title: row.title, url: row.url, updatedAt: row.updatedAt,
        turnCount: row.messageCount, partial: row.partial, syncedAt: row.syncedAt,
        matchedVia: via, ...(snippet ? { snippet } : {}),
      }))
  }

  /**
   * Metadata of every conversation the `@` menu may show, newest first, so
   * title matching runs in the browser. Same rows and order as an empty
   * {@link search}; no bodies, no snippets, no grants.
   */
  async catalog(signal?: AbortSignal): Promise<{ items: ConversationSearchResult[]; complete: boolean; bodies: boolean }> {
    signal?.throwIfAborted()
    const rows = (await this.store.listYielding('', undefined, CONVERSATION_CATALOG_MAX + 1, signal ? { signal } : {}))
      .filter(({ row }) => this.providerEnabled(row.provider))
    return {
      complete: rows.length <= CONVERSATION_CATALOG_MAX,
      // Metadata-only mirrors store no bodies, so a body search can find nothing.
      bodies: this.store.revisions.size > 0,
      items: rows.slice(0, CONVERSATION_CATALOG_MAX).map(({ key, row }) => ({
        uriId: key, provider: row.provider, title: row.title, url: row.url, updatedAt: row.updatedAt,
        turnCount: row.messageCount, partial: row.partial, syncedAt: row.syncedAt, matchedVia: 'recent' as const,
      })),
    }
  }

  stats() { return this.store.stats(PROVIDERS) }
  storageStats() { return this.store.storageStats() }

  /** Paginated browse for the management list — unlike {@link search}, includes `remoteMissing` rows. */
  browse(
    query: string, provider: ChatProvider | undefined, limit: number, offset: number,
  ): { items: ManagedConversation[]; total: number } {
    const { items, total } = this.store.page(query, provider, Math.max(1, Math.min(100, limit)), Math.max(0, offset))
    return {
      total,
      items: items.map(([uriId, row]): ManagedConversation => ({
        uriId, provider: row.provider, title: row.title, url: row.url, updatedAt: row.updatedAt,
        turnCount: row.messageCount, partial: row.partial, syncedAt: row.syncedAt, remoteMissing: row.remoteMissing,
      })),
    }
  }

  /** Permanently delete a synced conversation; refused while a sync could resurrect it mid-delete. */
  async remove(uriId: string): Promise<boolean> {
    if (this.sync.isRunning()) {
      throw new ReferenceAnythingError('cannot delete a conversation while a sync is in progress', 'REFERENCE_SYNC_IN_PROGRESS')
    }
    return this.store.remove(uriId)
  }

  async removeProvider(provider: ChatProvider): Promise<number> {
    if (this.sync.isRunning()) throw new ReferenceAnythingError('cannot clear provider data while a sync is in progress', 'REFERENCE_SYNC_IN_PROGRESS')
    return this.store.removeProvider(provider)
  }

  async removeRemoteMissing(): Promise<number> {
    if (this.sync.isRunning()) throw new ReferenceAnythingError('cannot clear remote-missing data while a sync is in progress', 'REFERENCE_SYNC_IN_PROGRESS')
    return this.store.removeRemoteMissing()
  }

  async removeOldAccounts(): Promise<number> {
    if (this.sync.isRunning()) throw new ReferenceAnythingError('cannot clear old-account data while a sync is in progress', 'REFERENCE_SYNC_IN_PROGRESS')
    return this.store.removeOldAccounts()
  }

  /** Durable per-provider sync status, independent of any single in-flight job. */
  syncStates() { return this.store.syncStateSummary() }

  getSettings(): SettingsRecord { return this.store.settings }
  /** Whether the user never changed a setting here nor synced a chat. */
  untouched(): boolean {
    return [...this.store.conversations.entries()].length === 0 && [...this.store.syncStates.entries()].length === 0
      && untouchedRecord(this.store.settings)
  }
  async restartDaemon(signal?: AbortSignal): Promise<boolean> {
    const runner = this.runner()
    await runner.restartDaemon(signal)
    await this.ensureBrowser(signal)
    return true
  }
  async discoverOpenCli(signal?: AbortSignal): Promise<OpenCliDiscovery> {
    return discoverOpenCli(this.store.settings.opencliPath, signal)
  }
  async installOpenCli(signal?: AbortSignal): Promise<OpenCliDiscovery> {
    const discovery = await installOpenCliPackage(signal)
    if (this.store.settings.opencliPath !== discovery.executable) {
      await this.store.setSettings({ ...this.store.settings, opencliPath: discovery.executable })
    }
    return discovery
  }
  updateSettings(value: unknown): Promise<SettingsRecord> {
    const submittedAgainst = this.store.settings
    const pending = (this.settingsUpdateQueue ?? Promise.resolve()).then(() => this.applySettings(value, submittedAgainst))
    // Keep the serialization tail fulfilled so one rejected mutation does not
    // prevent a later, valid settings request from running.
    this.settingsUpdateQueue = pending.then(() => undefined, () => undefined)
    return pending
  }

  private async applySettings(value: unknown, submittedAgainst: SettingsRecord): Promise<SettingsRecord> {
    const submitted = settingsRecordSchema.parse(value)
    const directoryChanged = !isDeepStrictEqual(
      submitted.cloudDriveDownloadDirectory,
      submittedAgainst.cloudDriveDownloadDirectory,
    )
    let validatedDirectory = submitted.cloudDriveDownloadDirectory
    if (directoryChanged) {
      const validateDirectory = this.validateDownloadDirectoryValue ?? validateDownloadDirectory
      validatedDirectory = await validateDirectory(validatedDirectory)
    }

    // Validation can be slow (especially for a network drive). Merge against a
    // fresh value so direct writers such as installOpenCli are not overwritten
    // by the snapshot captured before that await.
    const current = this.store.settings
    let settings = mergeSettingsUpdate(submittedAgainst, current, submitted)
    settings = { ...settings, tokenAccounts: current.tokenAccounts }
    if (directoryChanged) settings = { ...settings, cloudDriveDownloadDirectory: validatedDirectory }
    const enteringMetadataOnly = settings.historyMode === 'metadata-only' && current.historyMode !== 'metadata-only'
    const historyRangeChanged = settings.syncHistoryDays !== current.syncHistoryDays
    await this.store.setSettings(settings)
    if (enteringMetadataOnly) await this.store.clearMirrorContent()
    if (historyRangeChanged && settings.syncHistoryDays !== null) await this.store.removeOlderThan(settings.syncHistoryDays)
    this.armAutoSync()
    return settings
  }

  health(signal?: AbortSignal) {
    const settings = this.store.settings
    return new OpenCliRunner({ executable: settings.opencliPath, profile: settings.profile,
      timeoutMs: this.config.timeoutMs, maxStdoutBytes: this.config.maxStdoutBytes }).health(signal)
  }

  quickHealth(signal?: AbortSignal) {
    const settings = this.store.settings
    return new OpenCliRunner({ executable: settings.opencliPath, profile: settings.profile,
      timeoutMs: this.config.timeoutMs, maxStdoutBytes: this.config.maxStdoutBytes }).quickHealth(signal)
  }

  profiles(signal?: AbortSignal) {
    const settings = this.store.settings
    return new OpenCliRunner({ executable: settings.opencliPath, profile: '',
      timeoutMs: this.config.timeoutMs, maxStdoutBytes: this.config.maxStdoutBytes }).profiles(signal)
  }

  async ensureBrowser(signal?: AbortSignal): Promise<void> {
    const settings = this.store.settings
    const runner = this.runner()
    const connected = await runner.profiles(signal)
    const selected = connected.find(profile => profile.connected)
    if (selected && !settings.profile) {
      await this.store.setSettings({ ...settings, profile: selected.alias || selected.id })
      return
    }
    await runner.ensureBrowser(signal)
    const after = (await runner.profiles(signal)).find(profile => profile.connected)
    if (after) await this.store.setSettings({ ...settings, profile: after.alias || after.id })
  }

  hasToken(provider: ChatProvider): boolean {
    return isTokenProvider(provider) && Boolean(this.store.settings.tokenAccounts?.[provider])
  }

  async connectToken(provider: TokenProvider, disconnect: boolean, signal?: AbortSignal): Promise<SettingsRecord> {
    if (!isTokenProvider(provider)) throw new Error('Unsupported token provider')
    if (this.tokenMutation || this.renewals.has(provider) || this.sync.isRunning()) throw new Error('Wait for the current account operation or sync to finish')
    this.tokenMutation = true
    try {
      const previousId = this.store.settings.tokenAccounts?.[provider]
      if (disconnect) {
        this.tokenControllers.get(provider)?.abort()
        if (previousId) {
          try { await (await tokenEntry(previousId)).deletePassword() }
          catch { throw new Error('Could not remove the credential from the system keyring; unlock it and retry') }
        }
        const tokenAccounts = { ...this.store.settings.tokenAccounts }
        delete tokenAccounts[provider]
        await this.store.setSettings({ ...this.store.settings, tokenAccounts })
      } else {
        const id = previousId ?? randomUUID()
        const entry = await tokenEntry(id)
        await this.ensureBrowser(signal)
        const token = await this.runner().captureToken(provider, signal)
        const { accountScope } = await createWebChatClient(provider, token).identity(signal)
        signal?.throwIfAborted()
        try { await entry.setPassword(JSON.stringify({ token, accountScope })) }
        catch { throw new Error('Could not save the credential to the system keyring; no plaintext copy was saved') }
        this.tokenControllers.get(provider)?.abort()
        const { enabledProviders } = this.store.settings
        // Connecting an account is what switches its platform on, and only that one.
        try { await this.store.setSettings({ ...this.store.settings, enabledProviders: [...new Set([...enabledProviders, provider])], tokenAccounts: { ...this.store.settings.tokenAccounts, [provider]: id } }) }
        catch (error) { if (!previousId) await entry.deletePassword(); throw error }
      }
      this.tokenControllers.set(provider, new AbortController())
      return this.store.settings
    } finally { this.tokenMutation = false }
  }

  runner(): OpenCliRunner {
    const settings = this.store.settings
    const runner = new OpenCliRunner({ executable: settings.opencliPath, profile: settings.profile,
      timeoutMs: this.config.timeoutMs, maxStdoutBytes: this.config.maxStdoutBytes })
    runner.hasToken = provider => this.hasToken(provider)
    runner.tokenRequest = async (provider, operation, args, signal) => {
      if (!isTokenProvider(provider)) return undefined
      const id = this.store.settings.tokenAccounts?.[provider]
      if (!id) return undefined
      if (this.tokenMutation) throw new Error('Account connection is changing; retry after it finishes')
      let controller = this.tokenControllers.get(provider)
      if (!controller) { controller = new AbortController(); this.tokenControllers.set(provider, controller) }
      const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])])
      const call = async () => {
        let saved: { token: string; accountScope: string }
        // A locked keyring is not a login problem: never re-capture or fall back over it.
        try { saved = await readToken(id) } catch (error) { this.setCredentialState(provider, 'keyring_locked'); throw error }
        combined.throwIfAborted()
        return { saved, rows: await createWebChatClient(provider, saved.token).run(operation, args, saved.accountScope, combined) }
      }
      try {
        const { rows } = await call()
        this.setCredentialState(provider, 'connected')
        return rows
      } catch (error) {
        combined.throwIfAborted()
        if (!(error instanceof OpenCliError) || error.code !== 'PROVIDER_NOT_LOGGED_IN' || this.credentialStates.get(provider)?.state === 'keyring_locked') throw error
        // The token was refused: re-capture it from the user's browser once, for the same account only.
        const outcome = await this.renewToken(provider, id, combined)
        if (outcome === 'renewed') {
          const { rows } = await call()
          this.setCredentialState(provider, 'connected')
          return rows
        }
        // Not logged in: the browser adapter may still read it, under its own account check.
        if (outcome === 'needs_login' && BROWSER_FALLBACK.has(provider)) return undefined
        throw new OpenCliError(outcome === 'account_changed'
          ? `The browser is signed in to a different ${provider} account; reconnect in Reference Anything settings to switch accounts`
          : `${provider} login expired; sign in to ${provider} in the browser, then retry`, 'PROVIDER_NOT_LOGGED_IN', { cause: error })
      }
    }
    return runner
  }

  /** Non-secret credential state per token provider, for the settings page and diagnostics. */
  private readonly credentialStates = new Map<TokenProvider, { state: CredentialState; at: number }>()
  private readonly renewals = new Map<TokenProvider, Promise<RenewOutcome>>()

  private setCredentialState(provider: TokenProvider, state: CredentialState): void {
    this.credentialStates.set(provider, { state, at: Date.now() })
  }

  /** @returns the last known credential state of each connected token provider. */
  credentialStateList(): Array<{ provider: TokenProvider; state: CredentialState; at: number }> {
    return [...this.credentialStates].filter(([provider]) => this.hasToken(provider)).map(([provider, value]) => ({ provider, ...value }))
  }

  /**
   * Re-capture a refused token from the user's browser, once per provider at a time.
   *
   * Only the browser renews: the plugin never uses refresh tokens or rotates
   * cookies, so it cannot sign the user's own browser out. A capture for a
   * different account is never saved.
   */
  private renewToken(provider: TokenProvider, id: string, signal: AbortSignal): Promise<RenewOutcome> {
    const running = this.renewals.get(provider)
    if (running) return abortable(running, signal)
    const work = (async (): Promise<RenewOutcome> => {
      this.setCredentialState(provider, 'renewing')
      // Followers wait on this one attempt; it gets its own bound rather than the first caller's signal.
      const bound = AbortSignal.timeout(RENEW_TIMEOUT_MS)
      try {
        const expected = (await readToken(id)).accountScope
        let token: string
        try { token = await this.runner().captureToken(provider, bound) } catch { this.setCredentialState(provider, 'needs_login'); return 'needs_login' }
        const { accountScope } = await createWebChatClient(provider, token).identity(bound)
        if (accountScope !== expected) { this.setCredentialState(provider, 'account_changed'); return 'account_changed' }
        if (this.store.settings.tokenAccounts?.[provider] !== id) return 'needs_login'
        await (await tokenEntry(id)).setPassword(JSON.stringify({ token, accountScope }))
        this.setCredentialState(provider, 'connected')
        return 'renewed'
      } catch {
        this.setCredentialState(provider, 'needs_login')
        return 'needs_login'
      } finally { this.renewals.delete(provider) }
    })()
    this.renewals.set(provider, work)
    return abortable(work, signal)
  }

  async installAdapter(signal?: AbortSignal): Promise<boolean> {
    await this.installAdapterFrom(new URL('../../../opencli-plugin/', import.meta.url).href, signal)
    return true
  }

  /** Install the OpenCLI adapter shipped at `pluginUrl`; the core updater calls this after an update. */
  async installAdapterFrom(pluginUrl: string, signal?: AbortSignal): Promise<void> {
    const settings = this.store.settings
    const runner = new OpenCliRunner({ executable: settings.opencliPath, profile: settings.profile,
      timeoutMs: this.config.timeoutMs, maxStdoutBytes: this.config.maxStdoutBytes })
    await runner.installPlugin(pluginUrl, signal)
  }


  /**
   * (Re)arm the background sync timer from the current settings.
   *
   * Clears its own timers rather than swapping a `ctx.effect` disposer:
   * disposing is asynchronous, so re-arming through it left a window — one
   * that a couple of quick settings saves is enough to hit — where two
   * intervals were live at once.
   */
  private armAutoSync(): void {
    this.clearAutoSync()
    const settings = this.store.settings
    if (!settings.autoSync && !settings.syncOnStartup) return
    const period = settings.autoSyncMinutes * 60_000

    const tick = (): void => {
      if (this.sync.isRunning()) {
        this.ctx.logger.info('reference sync: skipping the auto-sync tick, a sync is still running')
        return
      }
      const providers = this.sync.eligibleProviders(settings.enabledProviders)
      if (providers.length === 0) {
        this.ctx.logger.info('reference sync: no provider is eligible for auto-sync right now')
        return
      }
      this.ctx.logger.info(`reference sync: auto-syncing ${providers.join(', ')}`)
      this.sync.start(providers, 'incremental', {
        // The tick's own gate is `isRunning`, so a job that never finishes
        // would silently cancel every later tick.
        deadlineMs: period * 2,
      })
    }

    // Jitter keeps every provider — and every dsh instance sharing a default
    // interval — off the same instant.
    if (settings.autoSync) {
      this.autoSyncInterval = setInterval(tick, jitter(period))
      this.autoSyncInterval.unref?.()
    }
    const delay = this.catchUpDelay(period)
    if (delay !== undefined) {
      this.autoSyncCatchUp = setTimeout(tick, delay)
      this.autoSyncCatchUp.unref?.()
    }
  }

  /**
   * How long to wait before a catch-up pass, or undefined when the last one
   * is recent enough that the regular interval will do.
   *
   * A plain interval only ever fires a full period after arming, so enabling
   * background sync — or restarting dsh after a day off — used to mean the
   * mirror stayed stale for up to a day before anything happened.
   */
  private catchUpDelay(period: number): number | undefined {
    let newest = 0
    for (const [, row] of this.store.syncStates.entries()) {
      const at = Date.parse(row.lastSyncAt || '')
      if (!Number.isNaN(at) && at > newest) newest = at
    }
    const elapsed = Date.now() - newest
    if (newest > 0 && elapsed < period) return undefined
    // Not immediately: startup is already the busiest moment in the process,
    // and nothing here is urgent to the second.
    return CATCH_UP_MIN_MS + Math.random() * (CATCH_UP_MAX_MS - CATCH_UP_MIN_MS)
  }

  private clearAutoSync(): void {
    if (this.autoSyncInterval) { clearInterval(this.autoSyncInterval); this.autoSyncInterval = undefined }
    if (this.autoSyncCatchUp) { clearTimeout(this.autoSyncCatchUp); this.autoSyncCatchUp = undefined }
  }
}

/** Apply only fields changed by this full-record request since its submission snapshot. */
function mergeSettingsUpdate(
  submittedAgainst: SettingsRecord,
  current: SettingsRecord,
  submitted: SettingsRecord,
): SettingsRecord {
  const merged: SettingsRecord = { ...current }
  const keys = new Set([...Object.keys(submittedAgainst), ...Object.keys(submitted)] as Array<keyof SettingsRecord>)
  for (const key of keys) {
    if (!isDeepStrictEqual(submitted[key], submittedAgainst[key])) {
      Object.assign(merged, { [key]: submitted[key] })
    }
  }
  return settingsRecordSchema.parse(merged)
}

/** Spread a period by ±10% so providers and instances do not all fire together. */
function jitter(period: number): number {
  return Math.round(period * (0.9 + Math.random() * 0.2))
}

function timestamp(value: string): number | undefined {
  const numeric = Number(value)
  if (Number.isFinite(numeric) && value.trim()) return numeric < 10_000_000_000 ? numeric * 1_000 : numeric
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? undefined : parsed
}

type CredentialState = 'connected' | 'renewing' | 'needs_login' | 'account_changed' | 'keyring_locked'
type RenewOutcome = 'renewed' | 'needs_login' | 'account_changed'
/** Providers whose OpenCLI page adapter can still read when the token channel cannot. */
const BROWSER_FALLBACK = new Set<string>(['deepseek', 'kimi'])
const RENEW_TIMEOUT_MS = 60_000

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return new Promise<T>((accept, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    work.then(value => { signal.removeEventListener('abort', abort); accept(value) },
      error => { signal.removeEventListener('abort', abort); reject(error) })
  })
}

/**
 * Project provider rows onto conversation turns. Thinking is not the answer, so it
 * is left out unless the user opted in; then it precedes the answer, tagged.
 */
export function projectRemoteTurns(rows: readonly ProviderTurnRow[], includeThinking = false): Array<ConversationItem & { attachments?: Array<ConversationAttachment & { locator?: string }> }> {
  return rows.filter(row => row.activeBranch !== false).sort((a, b) => a.ordinal - b.ordinal).flatMap(row => {
    const attachments = parseLiveAttachments(row.attachmentsJson)
    const answer = String(row.text || '')
    const thinking = includeThinking ? String(row.thinking || '').trim() : ''
    const text = thinking ? `<thinking>\n${thinking}\n</thinking>${answer ? `\n\n${answer}` : ''}` : answer
    if (!text.trim() && attachments.length === 0) return []
    return [{ role: row.role, text, ...(attachments.length ? { attachments } : {}) }]
  })
}

function parseLiveAttachments(raw: string): Array<ConversationAttachment & { locator?: string }> {
  try {
    const parsed: unknown = JSON.parse(raw || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.map((value, index) => {
      const row = value && typeof value === 'object' ? value as Record<string, unknown> : {}
      const name = String(row.name ?? 'attachment')
      const mimeType = String(row.mimeType ?? '')
      const locator = typeof row.locator === 'string' && row.locator ? row.locator : undefined
      const status = row.status === 'available' || row.status === 'expired' ? row.status : 'unavailable'
      return {
        attachmentId: String(row.attachmentId ?? row.id ?? index),
        kind: row.kind === 'image' || row.type === 'image' || mimeType.startsWith('image/') ? 'image' as const : 'file' as const,
        name, mimeType, size: Math.max(0, Number(row.size ?? 0) || 0), status,
        ...(locator ? { locator } : {}),
      }
    })
  } catch { return [] }
}

function encodeLiveCursor(ref: string, nextOrdinal: number): string {
  return Buffer.from(JSON.stringify({ v: 2, ref, nextOrdinal })).toString('base64url')
}

function decodeLiveCursor(value: string, expectedRef: string): number {
  try {
    const row = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, unknown>
    if (row.v !== 2 || row.ref !== expectedRef || !Number.isInteger(row.nextOrdinal) || Number(row.nextOrdinal) < 0) throw new Error()
    return Number(row.nextOrdinal)
  } catch {
    throw new ReferenceAnythingError('live reference cursor is malformed or belongs to another conversation', 'REFERENCE_INVALID_CURSOR')
  }
}
