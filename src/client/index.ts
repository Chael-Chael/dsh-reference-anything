import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createElement, useSyncExternalStore, type ReactNode } from 'react'
import type { InputTriggerServiceContract } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { ALL_LOCAL_AGENTS, ALL_PROVIDERS, defaultGroupSettings, defaultPickerSettings, defaultSettingsRecord, samePickerSettings, pickerSourceSchema, type ChatProvider, type LocalAgent, type PickerSettings, type PickerSource, type SettingsRecord } from '../wire.ts'
import { REFERENCE_ANYTHING_REMOTES, composeRemoteFace, type AgentCandidate, type DriveCandidate, type ReferenceAnythingRemoteFace, type SearchResult, type SyncStatus } from './remote.ts'
import { createCloudDriveSource, createCommandSource, createConversationSource, createFileSource, createLocalAgentSource, createPluginSource, createSearchDebounce, createSessionSource, createSkillSource, type RefreshablePickerSource } from './source.ts'
import { ConversationSettings, PAGE_SIZE, type SettingsSnapshot } from './components.tsx'
import {
  adoptMenuGroupTitleProjection, adoptMenuViewportTracking, adoptReferenceIconProjection, adoptSettingsIconProjection, adoptStyles,
} from './styles.ts'
import { createPickerMenuActionGuard, createPickerMenuUpdater } from './menu-update.ts'
import { adoptMenuOpening } from './menu-opening.ts'
import { adoptOfficialReferenceMenu } from './official-reference-menu.ts'
import { en, REFERENCE_ANYTHING_NS, zh } from './locale.ts'
import { recolorKubaiIcons, setKubaiIconColor } from './provider-icons.tsx'
import { refreshKubaiChips } from './styles.ts'
import { runSetupSequence, setupReady, type SetupStage } from './health.ts'
import { createAutoDismissNotice } from './notice.ts'
import { filterAgentCandidates, filterDriveCandidates } from './selection.ts'
import { createUpdateSource, SettingsReleaseIntro } from './update-menu.tsx'
import { pickDirectoryWithError } from './directory-picker.ts'
import { registerNativeReferenceText } from './native-reference-text.tsx'
import { draftStoreOf, restoreDraftTracking } from './draft-tracking.ts'
import { MIN_DRAFT_CHARS, createCandidateRecall, rankSuggestions, type CandidateFetcher, type RankedSuggestion, type SuggestionCandidate } from './suggest.ts'
import { HiddenSuggestionBar, SUGGESTIONS_VISIBLE, SuggestionBar, type SuggestionBarProps } from './suggestion-bar.tsx'
import { agentRowInsert, conversationRowInsert } from './source.ts'
import { HOST_GROUPS, createReferenceGroupRegistry, hostSourceLoaded } from './source-registry.ts'
import { createMenuQuery } from './menu-query.ts'
import { withDisplayPolicy } from './source.ts'
import { createChatConnector } from './connect-chats.ts'
import { createFirstRun, type FirstRun } from './first-run.tsx'
import { createGuideState, guideDue, newInstallation } from './guide-state.ts'
import { createTtlLoader } from './ttl-loader.ts'
import { agentCatalogKey, createCatalogCache, filterAgentCatalog, filterConversationCatalog, type Catalog } from './catalog.ts'

/** How long the @ agent group reuses a Chat Import compatibility answer. */
const CHAT_IMPORT_STATUS_TTL_MS = 30_000
/** Age after which a local-agent catalog is refreshed behind the menu. */
const AGENT_CATALOG_TTL_MS = 15_000
/** Same for commands, skills and the local plugin list. */
const GROUP_CATALOG_TTL_MS = 15_000
const CONVERSATION_CATALOG_TTL_MS = 15_000
const LIST_CATALOG_TTL_MS = 10_000
/** Consecutive unanswered progress queries, one per second, before a sync counts as lost. */
const POLL_FAILURE_LIMIT = 5
/** A progress query without any answer counts as unanswered after this long; otherwise the sync row could never unlock. */
const POLL_TIMEOUT_MS = 30_000
/** How long a new empty conversation may take to appear before we say that no project is open. */
const COMPOSER_WAIT_MS = 3_000

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    referenceCandidates: unknown
  }
}

// `ctx.remote.commands` is a separately injected Remote face. Declaring only
// `remote` lets the @ source register, but its candidate request can fail and
// the input-trigger menu then removes the Commands group as a failed source.
export const inject = [
  'inputTriggers', 'remote', 'remote.commands', 'remote.skills', 'remote.fileReferences', 'remote.sessionReferenceResolver',
  'slots', 'locale', 'sessions', 'uiWorkspace', 'sidebarRight', 'uiConversation',
]

export function apply(ctx: ClientContext): void {
  adoptStyles()
  ctx.effect(() => adoptMenuOpening(ctx.inputTriggers), 'reference-anything.client.menu-opening')
  ctx.effect(() => adoptSettingsIconProjection(), 'reference-anything.client.settings-icon-projection')
  ctx.effect(() => adoptMenuViewportTracking(), 'reference-anything.client.menu-viewport-tracking')
  ctx.effect(() => adoptReferenceIconProjection(), 'reference-anything.client.icon-projection')
  let remote: ReferenceAnythingRemoteFace | undefined
  const scope = createSnapshotStore<SettingsSnapshot>({
    settings: defaultSettingsRecord(), loading: true,
  })
  /** Groups other plugins add to the `@` menu; see `source-registry.ts`. */
  const groups = createReferenceGroupRegistry(pickerSourceSchema.options)
  ;(ctx.reflect as unknown as { provide?(name: string, value: unknown): void }).provide?.('referenceSources', groups)
  let currentJob = ''
  let lastSyncFinishedAt: string | undefined
  let poll: ReturnType<typeof setInterval> | undefined
  let pollFailures = 0
  let activeConversationSource: RefreshablePickerSource | undefined
  let activeDriveSource: RefreshablePickerSource | undefined
  let refreshGeneration = 0
  /** The Host answered at least once; before that the store holds placeholders that must never be saved. */
  let settingsKnown = false
  const t = ctx.locale.bind(REFERENCE_ANYTHING_NS)
  const notices = createAutoDismissNotice(() => scope.getSnapshot(), value => { scope.set(value) })
  let applySources: ((picker: PickerSettings | undefined) => void) | undefined
  ctx.effect(() => ctx.locale.register(REFERENCE_ANYTHING_NS, { zh, en }), 'reference-anything.client.dictionaries')
  ctx.effect(() => adoptMenuGroupTitleProjection(t, () => (scope.getSnapshot().settings.picker ?? defaultPickerSettings()).agents), 'reference-anything.client.menu-group-localization')

  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T => {
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
    return result.value
  }
  /** Drive failures stay on the drive row. One left by an action outlives the refresh that follows it. */
  let openListActionFailed = false
  const openListFailure = (error?: unknown): void => {
    openListActionFailed = error !== undefined
    scope.set({ ...scope.getSnapshot(), openListError: error === undefined ? undefined : message(error) })
  }
  /** `polling` follows index progress: the driver catalogue on screen cannot change meanwhile, so it is not read again. */
  const refreshOpenList = async (polling = false): Promise<void> => {
    if (!remote || !hostSourceLoaded(HOST_GROUPS.drives!.source, scope.getSnapshot().loadedSources)) return
    try {
      const { openList: shown, openListDrivers: known } = scope.getSnapshot()
      const reuse = polling && shown?.mode !== undefined && known !== undefined
      const status = reuse ? shown : unwrap(await remote.openListStatus())
      if (!reuse) scope.set({ ...scope.getSnapshot(), openList: status })
      const [drivers, mounts] = status.mode === undefined ? [undefined, undefined] : await Promise.all([
        reuse ? known : remote.openListDrivers().then(unwrap).catch(() => undefined), remote.openListMounts().then(unwrap).catch(() => undefined),
      ])
      const finalStatus = status.mode === undefined ? status : unwrap(await remote.openListStatus())
      const previousMounts = scope.getSnapshot().openListMounts
      scope.set({ ...scope.getSnapshot(), openList: finalStatus, openListDrivers: drivers, openListMounts: mounts, ...(openListActionFailed ? {} : { openListError: undefined }) })
      const before = previousMounts?.map(mount => `${mount.id}:${mount.name}:${mount.enabled}:${mount.status}`).join('|') ?? ''
      const after = mounts?.map(mount => `${mount.id}:${mount.name}:${mount.enabled}:${mount.status}`).join('|') ?? ''
      if (before !== after) void activeDriveSource?.refreshCachedMenu({ refetch: true })
    } catch (error) {
      if (!openListActionFailed) scope.set({ ...scope.getSnapshot(), openListError: message(error) })
    }
  }
  // The @ agent group asks on every keystroke; the answer only changes on install/upgrade.
  const chatImportStatus = createTtlLoader(async () => {
    if (!remote) throw new Error('remote is not mounted')
    return unwrap(await remote.chatImportStatus())
  }, CHAT_IMPORT_STATUS_TTL_MS)
  const refreshChatImport = async (): Promise<void> => {
    if (!remote) return
    chatImportStatus.clear()
    try { const chatImport = await chatImportStatus.get(); scope.set({ ...scope.getSnapshot(), chatImport, chatImportError: undefined }) }
    catch (error) { scope.set({ ...scope.getSnapshot(), chatImportError: message(error) }) }
  }
  let agentsCounted: Promise<void> | undefined
  const refreshAgentStats = (): Promise<void> => agentsCounted = countAgents()
  const countAgents = async (): Promise<void> => {
    if (!remote) return
    try { const agentStats = unwrap(await remote.agentStats()); scope.set({ ...scope.getSnapshot(), agentStats }) }
    catch { /* Optional local-agent source. */ }
  }
  /** How far the first-run guide got; the Host stores it. */
  const guide = createGuideState(() => remote)
  ctx.effect(() => () => { guide.dispose() }, 'reference-anything.client.guide-state')
  let firstRun: FirstRun | undefined
  let webChatLoaded = true
  /** Ask the Host which sources are loaded; rebuild the menu groups when that changed. */
  const refreshLoadedSources = async (): Promise<void> => {
    if (!remote) return
    const result = await remote.sources()
    if (!result.ok) return
    const previous = scope.getSnapshot().loadedSources
    if (previous && previous.length === result.value.length && previous.every(id => result.value.includes(id))) return
    scope.set({ ...scope.getSnapshot(), loadedSources: result.value })
    reapplySources()
  }
  /**
   * Switch the plugin row behind a built-in group. Off unloads that source for
   * the model as well as the menu; on also shows its group again.
   */
  const setGroupPlugin = async (group: string, enabled: boolean): Promise<boolean> => {
    const row = HOST_GROUPS[group]?.row
    type ChangeResult = { ok: boolean; value?: { changed?: boolean; application?: string; error?: { code: string } }; error?: { message: string } }
    const manager = (ctx.reflect as unknown as { get(name: string): unknown }).get('remote.pluginManager') as {
      listPlugins(): Promise<{ ok: boolean; value?: ReadonlyArray<{ entryId?: string; patchId?: string }> }>
      setPluginEnabled(id: string, enabled: boolean): Promise<ChangeResult>
    } | undefined
    if (!row || !manager) return false
    try {
      // The plugin manager addresses Loader entries, not patch rows: find the entry this row created.
      const plugins = await manager.listPlugins()
      const entryId = plugins.ok ? plugins.value?.find(item => item.patchId === row)?.entryId : undefined
      if (!entryId) return false
      const result = await manager.setPluginEnabled(entryId, enabled)
      // A reload can report another entry's failure while this row did change;
      // the Host's own source roster then decides what the panel shows.
      const failure = !result.ok ? result.error?.message
        : result.value?.application === 'failed' && result.value.changed !== true ? result.value.error?.code ?? 'failed' : undefined
      await refreshLocal()
      if (failure) throw new Error(`${row}: ${failure}`)
      return true
    } catch (error) {
      scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined })
      return true
    }
  }
  /** Mirror figures from the Web-chat Remote and the temp directory from the drive Remote; either may be off. */
  const loadStorage = async () => {
    if (!remote) return scope.getSnapshot().storage
    const [mirror, drive] = await Promise.all([remote.storageStats(), remote.driveStatus()])
    webChatLoaded = mirror.ok
    const base = mirror.ok ? mirror.value : { bytes: 0, conversations: 0, remoteMissing: 0, oldAccountConversations: 0 }
    return { ...base, ...(drive.ok ? { systemTempDirectory: drive.value.systemTempDirectory } : {}) }
  }
  /** Undefined when the figures could not be read; callers keep the last known ones. */
  const loadStats = async () => {
    try { return remote && unwrap(await remote.stats()) } catch { return undefined }
  }
  /** Undefined when profiles could not be listed; bridge health reports that failure. */
  const loadProfiles = async () => {
    try { return remote && unwrap(await remote.profiles()) } catch { return undefined }
  }
  /** Refresh settings and local mirror figures without starting OpenCLI. */
  const refreshLocal = async (): Promise<void> => {
    if (!remote) return
    const generation = ++refreshGeneration
    try {
      const [settings, storageResult, freshStats] = await Promise.all([remote.settingsGet(), loadStorage(), loadStats(), refreshLoadedSources()])
      if (generation !== refreshGeneration) return
      const stats = freshStats ?? scope.getSnapshot().stats
      const currentSettings = unwrap(settings)
      settingsKnown = true
      applySources?.(currentSettings.picker)
      scope.set({ ...scope.getSnapshot(), settings: currentSettings, stats, storage: storageResult,
        error: !stats && webChatLoaded ? 'Local conversation statistics are unavailable until the DSH host is restarted.' : undefined, loading: false })
      void activeConversationSource?.refreshCachedMenu()
      void refreshOpenList()
      void refreshAgentStats()
      void refreshChatImport()
    } catch (error) {
      if (generation === refreshGeneration) scope.set({ ...scope.getSnapshot(), error: error instanceof Error ? error.message : String(error), loading: false })
    }
  }
  /** Run the explicit OpenCLI viability probes as well as refreshing local data. */
  const refresh = async (): Promise<void> => {
    if (!remote) return
    const generation = ++refreshGeneration
    scope.set({ ...scope.getSnapshot(), loading: true })
    try {
      const webChatOn = hostSourceLoaded(HOST_GROUPS.conversations!.source, scope.getSnapshot().loadedSources)
      const [settings, health, storageResult, freshStats, listed] = await Promise.all([remote.settingsGet(), webChatOn ? remote.health() : Promise.resolve({ ok: false as const, error: { code: 'SOURCE_UNAVAILABLE', message: '' } }), loadStorage(), loadStats(), loadProfiles()])
      // A failed probe is an error only while the Web-chat source is loaded.
      if (!health.ok && webChatLoaded) unwrap(health)
      // The health probe can start the daemon, which a list read beside it may have missed.
      const missed = health.ok && health.value.daemonRunning && !listed?.some(profile => profile.connected)
      const profiles = (missed ? await loadProfiles() : undefined) ?? listed ?? scope.getSnapshot().profiles
      if (generation !== refreshGeneration) return
      const stats = freshStats ?? scope.getSnapshot().stats
      const currentSettings = unwrap(settings)
      settingsKnown = true
      applySources?.(currentSettings.picker)
      scope.set({ ...scope.getSnapshot(), settings: currentSettings, health: health.ok ? health.value : scope.getSnapshot().health, profiles, stats, storage: storageResult,
        error: !stats ? 'Local conversation statistics are unavailable until the DSH host is restarted.' : undefined, loading: false })
      quickHealthError = undefined
      quickHealthCheckedAt = Date.now()
      fullHealthCheckedAt = quickHealthCheckedAt
      void activeConversationSource?.refreshCachedMenu()
      void refreshOpenList()
      void refreshAgentStats()
      void refreshChatImport()
    } catch (error) {
      if (generation === refreshGeneration) scope.set({ ...scope.getSnapshot(), error: error instanceof Error ? error.message : String(error), loading: false })
    }
  }
  let quickHealthPending = false
  let quickHealthCheckedAt = 0
  let fullHealthCheckedAt = 0
  let quickHealthError: string | undefined
  const quickRefreshOnOpen = async (full = false): Promise<void> => {
    // Keep full-check update diagnostics from being overwritten by a quick probe.
    full ||= fullHealthCheckedAt > 0
    if (!remote || quickHealthPending || (full ? Date.now() - fullHealthCheckedAt < 300_000 : Date.now() - quickHealthCheckedAt < 30_000)) return
    const settings = scope.getSnapshot().settings
    if (!(settings.picker ?? defaultPickerSettings()).conversations.enabled) return
    // No Web-chat source, nothing to probe.
    if (!hostSourceLoaded(HOST_GROUPS.conversations!.source, scope.getSnapshot().loadedSources)) return
    quickHealthPending = true
    quickHealthError = undefined
    void activeConversationSource?.refreshCachedMenu()
    const activeRemote = remote
    try {
      const health = unwrap(await (full ? activeRemote.health(AbortSignal.timeout(15_000)) : activeRemote.quickHealth(AbortSignal.timeout(15_000))))
      if (remote !== activeRemote) return
      scope.set({ ...scope.getSnapshot(), health })
    } catch (error) {
      if (remote !== activeRemote) return
      quickHealthError = message(error)
      scope.set({ ...scope.getSnapshot(), error: quickHealthError })
    }
    finally {
      quickHealthPending = false
      quickHealthCheckedAt = Date.now()
      if (full) fullHealthCheckedAt = quickHealthCheckedAt
      void activeConversationSource?.refreshCachedMenu()
    }
  }
  /**
   * Re-read provider statistics only.
   *
   * Deliberately not `refresh()`: that also probes OpenCLI health, which
   * spawns several processes, and this runs on a timer while the panel is open.
   * A failure leaves the last known figures rather than replacing the panel
   * with an error — the next tick tries again.
   */
  // These defer rapid typing but deliberately retain no prior search rows.
  // Local-agent rows per working directory (the Host scopes them by the session's cwd), so a
  // new session in the same workspace reuses them; the menu filters them locally.
  const agentCatalogs = createCatalogCache<AgentCandidate>(AGENT_CATALOG_TTL_MS)
  const agentCatalogFor = async (sessionId: SessionId, signal: AbortSignal): Promise<Catalog<AgentCandidate> | undefined> => {
    const current = remote
    if (!current) return undefined
    try {
      return await agentCatalogs.get(agentCatalogKey(sessions, sessionId), signal, async loadSignal => unwrap(await current.agentCatalog(sessionId, loadSignal)))
    } catch {
      signal.throwIfAborted()
      // An older Host has no catalog, or it failed: fall back to per-query search.
      return undefined
    }
  }
  // Lists that change only on install or toggle; each keystroke filters them locally.
  /** Menus of groups made with `defineReferenceGroup`, answered through the core Remote. */
  const menuQuery = createMenuQuery(() => {
    const current = remote
    return current ? {
      catalog: async (source, signal) => unwrap(await current.referenceCatalog({ source }, signal)),
      search: async (source, query, limit, signal) => unwrap(await current.referenceSearch({ source, query, limit }, signal)),
    } : undefined
  }, GROUP_CATALOG_TTL_MS)
  /** Every visible web conversation's metadata; title matching then runs in the browser. */
  const conversationCatalogs = createCatalogCache<SearchResult>(CONVERSATION_CATALOG_TTL_MS)
  const conversationCatalog = async (signal: AbortSignal): Promise<(Catalog<SearchResult> & { bodies?: boolean }) | undefined> => {
    const current = remote
    if (!current) return undefined
    try {
      return await conversationCatalogs.get('all', signal, async loadSignal => unwrap(await current.catalog(loadSignal)))
    } catch (error) {
      if (signal.aborted) throw error
      return undefined // older Host without a catalog, or a failed load: search on the Host as before
    }
  }
  const listCatalogs = createCatalogCache<unknown>(LIST_CATALOG_TTL_MS)
  const cachedList = async <T,>(key: string, signal: AbortSignal, load: (signal: AbortSignal) => Promise<readonly T[]>): Promise<readonly T[]> =>
    (await listCatalogs.get(key, signal, async loadSignal => ({ items: await load(loadSignal), complete: true }))).items as readonly T[]
  const conversationSearch = createSearchDebounce<SearchResult>('conversations')
  const agentSearch = createSearchDebounce<AgentCandidate>('agents')
  const driveSearch = createSearchDebounce<DriveCandidate>('drives')
  const refreshStats = async (): Promise<void> => {
    const stats = await loadStats()
    // An unchanged poll must not touch the store: every write re-renders the whole panel.
    if (!stats || JSON.stringify(stats) === JSON.stringify(scope.getSnapshot().stats)) return
    try { await refreshStorage(stats) } catch { /* keep showing the last known statistics */ }
  }
  /** The mirror Remote does not know the drive's temp directory; keep the one already read. */
  const refreshStorage = async (stats = scope.getSnapshot().stats): Promise<void> => {
    if (!remote) return
    const storage = unwrap(await remote.storageStats())
    scope.set({ ...scope.getSnapshot(), stats, storage: { ...scope.getSnapshot().storage, ...storage } })
  }
  const browse = async (query: string, provider: ChatProvider | undefined, offset: number): Promise<void> => {
    if (!remote) return
    try {
      const page = unwrap(await remote.browse({ query, ...(provider ? { provider } : {}), limit: PAGE_SIZE, offset }))
      scope.set({ ...scope.getSnapshot(), browse: { query, provider, offset, page }, error: undefined })
    } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
  }
  const deleteConversation = async (uriId: string): Promise<void> => {
    if (!remote) return
    try {
      unwrap(await remote.deleteConversation({ uriId }))
      conversationCatalogs.clear()
      const current = scope.getSnapshot().browse
      await browse(current?.query ?? '', current?.provider, current?.offset ?? 0)
      await refreshStats()
    } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
  }
  const pollJob = async (): Promise<void> => {
    if (!remote || !currentJob) return
    const jobId = currentJob
    let status: SyncStatus | undefined
    try {
      status = unwrap(await answered(remote.syncStatus({ jobId }), POLL_TIMEOUT_MS))
    } catch (error) {
      if (jobId !== currentJob || !poll) return
      // One lost reply does not end the sync. Give up only when progress stays
      // unreachable, and then drop the job so its button can be used again.
      if (++pollFailures < POLL_FAILURE_LIMIT) { scope.set({ ...scope.getSnapshot(), error: message(error) }); return }
      clearInterval(poll); poll = undefined
      scope.set({ ...scope.getSnapshot(), sync: undefined, error: message(error) })
      void activeConversationSource?.refreshCachedMenu()
      return
    }
    // A slow reply for an earlier job, or one that already finished.
    if (jobId !== currentJob || !poll) return
    const recovered = pollFailures > 0
    pollFailures = 0
    try {
      const before = scope.getSnapshot()
      if (recovered || JSON.stringify(status) !== JSON.stringify(before.sync)) {
        scope.set({ ...before, sync: status, ...(recovered ? { error: undefined } : {}) })
        void activeConversationSource?.refreshCachedMenu()
      }
      if (!status || status.status !== 'running') {
        if (status) lastSyncFinishedAt = new Date().toISOString()
        conversationCatalogs.clear()
        clearInterval(poll)
        poll = undefined
        await refreshLocal()
        const current = scope.getSnapshot().browse
        if (current) await browse(current.query, current.provider, current.offset)
        await activeConversationSource?.refreshCachedMenu({ refetch: true })
      }
    } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
  }

  /** Read the Host's startup update check without delaying local settings. */
  const refreshUpdateStatus = async (): Promise<void> => {
    const activeRemote = remote
    if (!activeRemote) return
    try {
      const update = unwrap(await activeRemote.updateStatus())
      if (remote === activeRemote) {
        if (update.updateAvailable) notices.show(t('notice.updateAvailable', { version: update.latestVersion }), { update })
        else scope.set({ ...scope.getSnapshot(), update })
      }
    } catch { /* Update checks are advisory; the manual button can retry. */ }
  }

  ctx.effect(async () => {
    // Each source's Remote exists only while that source is loaded; one that
    // cannot mount must not take the others, or the settings panel, with it.
    const mounted = await Promise.allSettled(REFERENCE_ANYTHING_REMOTES.map(item => ctx.remote.$mount(item.contribution)))
    const disposers = mounted.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
    mounted.forEach((result, index) => { if (result.status === 'rejected') console.warn(`[reference-anything] ${REFERENCE_ANYTHING_REMOTES[index]!.key} Remote not mounted: ${message(result.reason)}`) })
    const dispose = () => { for (const disposeOne of disposers) void disposeOne() }
    const reflect = ctx.reflect as unknown as { get(name: string): unknown }
    chatImportStatus.clear(); agentCatalogs.clear(); listCatalogs.clear(); menuQuery.clear(); conversationCatalogs.clear()
    remote = composeRemoteFace(Object.fromEntries(REFERENCE_ANYTHING_REMOTES.map(item => [item.key, reflect.get(`remote.${item.key}`) as object | undefined])))
    await refreshLocal()
    void quickRefreshOnOpen()
    void refreshUpdateStatus()
    void guide.load()
    return () => { remote = undefined; chatImportStatus.clear(); agentCatalogs.clear(); listCatalogs.clear(); menuQuery.clear(); conversationCatalogs.clear(); if (poll) clearInterval(poll); dispose() }
  }, 'reference-anything.client.remote')

  const inputTriggers = ctx.get('inputTriggers') as InputTriggerServiceContract
  // The boot roster includes entries whose apply() has not run yet; registration order cannot decide ownership.
  const loader = ctx.get('loader') as { internal?: { manifest?: { plugins: { id: string }[] } } } | undefined
  const officialReferences = loader?.internal?.manifest?.plugins.some(row => row.id === '@deepseek-ai/dsh-client-ui-reference') === true
  if (officialReferences) ctx.effect(() => adoptOfficialReferenceMenu(inputTriggers, () => scope.getSnapshot().settings.picker ?? defaultPickerSettings(), t), 'reference-anything.client.official-reference-menu')
  const sessions = (ctx as unknown as { sessions: ISessions }).sessions
  const filePreview = { sessions, openResource: (address: string) => {
    (ctx as unknown as { sidebarRight: { openResource(address: string): void } }).sidebarRight.openResource(address)
  } }
  // Native Desktop drops/pastes keep this owner even when file candidates are hidden.
  const nativeReference = createFileSource(async () => [], t, undefined, filePreview)
  if (!officialReferences) {
    ctx.effect(() => inputTriggers.registerSource({
      trigger: '@', name: 'reference', candidates: async () => [], onPick: () => undefined,
      codec: nativeReference.codec, openReference: nativeReference.openReference,
    }), 'reference-anything.client.native-reference')
    registerNativeReferenceText(ctx, (sessionId, path) => {
      nativeReference.openReference!({ sessionId }, { ref: `@${path}`, appearance: 'file' })
    }, t)
  }
  const referenceCandidates = <T,>(sessionId: SessionId, signal: AbortSignal, lookup: () => Promise<T>): Promise<T> => {
    if (sessions.binding(sessionId) === undefined) throw new Error(`reference candidates require a retained session "${sessionId}"`)
    return sessions.using(sessionId, { source: 'referenceCandidates', signal }, async reference => {
      signal.throwIfAborted()
      const state = reference.binding.session.getSnapshot()
      if (state.openState !== 'open') throw state.openError ?? new Error(`session "${sessionId}" is not open`)
      const result = await lookup()
      signal.throwIfAborted()
      return result
    })
  }
  const updateMenu = createPickerMenuUpdater(inputTriggers, sessions)
  const guardMenuActions = createPickerMenuActionGuard(inputTriggers, sessions)
  const installPackageUpdate = async () => {
    if (!remote) throw new Error(t('menu.updateDisconnected'))
    const result = unwrap(await remote.installUpdate())
    const update = unwrap(await remote.updateStatus())
    notices.show(t(result.restartRequired ? 'notice.updateInstalled' : 'notice.upToDate', { version: result.version }), { update, error: undefined })
    return result
  }
  ctx.effect(() => {
    const source = createUpdateSource(async () => {
      const activeRemote = remote
      if (!activeRemote) return undefined
      const previous = scope.getSnapshot().update
      const update = unwrap(await (previous && Date.now() - previous.checkedAt >= 3_600_000
        ? activeRemote.checkUpdate() : activeRemote.updateStatus()))
      if (remote !== activeRemote) return undefined
      scope.set({ ...scope.getSnapshot(), update })
      return update
    }, installPackageUpdate, updateMenu, t, ctx.locale, async () => newInstallation(guide.getSnapshot()))
    const unregister = inputTriggers.registerSource(source)
    return () => { unregister(); source.dispose() }
  }, 'reference-anything.client.update-menu')
  /** Why a sync would only fail. Chats that were read before keep their sync row: opening the browser is enough for them. */
  const missingConnection = (): 'platform' | 'setup' | undefined => {
    const { settings: { enabledProviders, tokenAccounts }, health, loading } = scope.getSnapshot()
    if (loading) return undefined
    if (enabledProviders.length === 0) return 'platform'
    if (!health || enabledProviders.every(provider => tokenAccounts?.[provider as keyof typeof tokenAccounts])) return undefined
    if (!health.version || !health.opencliCompatible || health.extensionState === 'disconnected' || health.extensionCompatible === false) return 'setup'
    return undefined
  }
  const openConnectionGuide = (missing: ReturnType<typeof missingConnection>) => {
    firstRun?.open('connect', missing === 'setup' ? scope.getSnapshot().settings.enabledProviders : [])
  }
  let sourceDisposers: Array<() => void> = []
  let appliedPicker: PickerSettings | undefined
  const registerSources = (picker: PickerSettings) => {
    const shortcuts: Record<string, Array<PickerSource>> = {}
    const sourceAliasTargets: Partial<Record<PickerSource, Record<string, string>>> = {}
    for (const key of pickerSourceSchema.options) {
      const sourceAliases = picker[key].sourceAliases ?? {}
      const defaultSourceAliases = key === 'conversations'
        ? Object.fromEntries(ALL_PROVIDERS.map(provider => [provider, [provider]]))
        : key === 'agents'
          ? Object.fromEntries(ALL_LOCAL_AGENTS.map(agent => [agent, [agent, ...({ 'claude-code': ['cc'], kimi: ['kimi-cli', 'kimi-code'], grokbuild: ['grok-build'], mimocode: ['mimo'] } as Partial<Record<string, string[]>>)[agent] ?? []]]))
          : key === 'drives'
            ? Object.fromEntries((scope.getSnapshot().openListMounts ?? []).map(mount => [mount.name, [mount.name]]))
            : {}
      const effectiveSourceAliases = Object.fromEntries(Object.entries({ ...defaultSourceAliases, ...sourceAliases })
        .map(([target, aliases]) => [target, [...new Set([...(defaultSourceAliases[target as keyof typeof defaultSourceAliases] ?? []), ...aliases])]]))
      sourceAliasTargets[key] = Object.fromEntries(Object.entries(effectiveSourceAliases).flatMap(([target, aliases]) => aliases.map(alias => [alias.trim().toLocaleLowerCase(), target])))
      const aliases = [
        ...(picker[key].shortcut
          ? picker[key].shortcut.split(',')
          : (picker[key].aliases ?? defaultPickerSettings()[key].aliases ?? [])),
        ...Object.values(effectiveSourceAliases).flat(),
      ]
      for (const alias of aliases) {
        const normalized = alias.trim().toLocaleLowerCase()
        if (!normalized) continue
        const scopes = shortcuts[normalized] ?? (shortcuts[normalized] = [])
        if (!scopes.includes(key)) scopes.push(key)
      }
    }
    const optionsFor = (key: PickerSource) => ({
      order: picker[key].order,
      sort: picker[key].sort,
      limit: picker[key].limit,
      maxCandidates: picker[key].maxCandidates,
      shortcut: undefined,
      shortcuts,
      ...(key === 'agents' || key === 'conversations' ? { sourceAliasTargets: sourceAliasTargets[key] } : {}),
      displayMode: picker.displayMode,
      exactRows: picker.exactRows,
      updateMenu,
      guardMenuActions,
      fileBrowsing: (sessionId: SessionId) => {
        if (!officialReferences) return false
        const actx = sessions.scope(sessionId)
        return actx !== undefined && (inputTriggers.sessionOf(actx as ClientContext).headers.getSnapshot().get('reference')?.length ?? 0) > 1
      },
    })
    const source = createConversationSource(async (query, provider, signal, limit) => {
      const contentBelow = Math.min(limit, picker.conversations.limit)
      const catalog = await conversationCatalog(signal)
      if (catalog?.complete) {
        const local = filterConversationCatalog(catalog.items, query, provider, limit, contentBelow)
        // Titles fill the visible rows, or no bodies are stored: the Host would find nothing more.
        if (!local.needsContent || catalog.bodies === false) { void quickRefreshOnOpen(true); return local.rows }
      }
      return conversationSearch.run(query, signal, async () => {
        // Re-read after the debounce: the Remote can unmount with its scope.
        if (!remote) return []
        void quickRefreshOnOpen(true)
        // Bodies are scanned only while titles fill less than the visible rows.
        return unwrap(await remote.search({ query, ...(provider ? { provider } : {}), limit, contentBelow }, signal))
      })
    }, t, optionsFor('conversations'), {
        health: () => scope.getSnapshot().health,
        healthCheck: () => ({ pending: quickHealthPending, error: quickHealthError }),
        sync: async () => {
          const missing = missingConnection()
          if (missing) { openConnectionGuide(missing); return }
          if (window.confirm(t('firstRun.menuSyncConfirm'))) await startSync(scope.getSnapshot().settings.enabledProviders, 'incremental')
        },
        missing: missingConnection,
        connect: () => { openConnectionGuide(missingConnection()) },
        status: () => scope.getSnapshot().sync,
        lastSyncedAt: () => lastSyncFinishedAt ?? scope.getSnapshot().stats
          ?.map(row => row.lastSyncedAt).filter(Boolean)
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0],
        lastSourceResult: () => {
          const snapshot = scope.getSnapshot()
          if (snapshot.sync) return undefined
          const enabled = snapshot.settings.enabledProviders
          const stats = new Map(snapshot.stats?.map(row => [row.provider, row]))
          return {
            success: enabled.filter(provider => {
              const row = stats.get(provider)
              return row !== undefined && row.status !== 'error' && Boolean(row.lastSyncedAt)
            }).length,
            total: enabled.length,
          }
        },
      })
    activeConversationSource = source
    const disposers: Array<() => void> = []
    const loaded = scope.getSnapshot().loadedSources
    const live = (group: PickerSource) => picker[group].enabled && hostSourceLoaded(HOST_GROUPS[group]?.source, loaded)
    if (live('conversations')) disposers.push(inputTriggers.registerSource(source))
    if (picker.commands.enabled) disposers.push(inputTriggers.registerSource(createCommandSource((sessionId, signal) =>
      cachedList(`commands:${sessionId}`, signal, async () => unwrap(await ctx.remote.commands.list(sessionId))), t, optionsFor('commands'))))
    if (picker.skills.enabled) disposers.push(inputTriggers.registerSource(createSkillSource((sessionId, signal) =>
      cachedList(`skills:${sessionId}`, signal, async (loadSignal) => {
        const result = await ctx.remote.skills.list({ sessionId }, loadSignal)
        if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
        return result.value.skills
      }), t, optionsFor('skills'))))
    if (picker.files.enabled || officialReferences) {
      const files = createFileSource(async (sessionId, query, signal) => {
        // Disabled sources still register codecs for saved RA chips.
        if (!picker.files.enabled) return []
        const result = await referenceCandidates(sessionId, signal, () => ctx.remote.fileReferences.list(sessionId, query, signal))
        return result.ok ? result.value : []
      }, t, { ...optionsFor('files'), prefixOnly: officialReferences }, filePreview)
      if (officialReferences) delete files.header
      disposers.push(inputTriggers.registerSource(files))
    }
    if (picker.sessions.enabled || officialReferences) disposers.push(inputTriggers.registerSource(createSessionSource(async (sessionId, query, signal) => {
      if (!picker.sessions.enabled) return []
      const result = await referenceCandidates(sessionId, signal, () => ctx.remote.sessionReferenceResolver.candidates(sessionId, query, signal))
      return result.ok ? result.value : []
    }, t, { ...optionsFor('sessions'), prefixOnly: officialReferences }, sessions)))
    if (live('agents')) disposers.push(inputTriggers.registerSource(createLocalAgentSource(async (sessionId, query, signal, limit, kind) => {
      const pick = (found: readonly AgentCandidate[]): AgentCandidate[] => {
        const rows = filterAgentCandidates(found, scope.getSnapshot().settings.enabledAgents)
        return [...rows.filter(row => row.warning !== undefined), ...rows.filter(row => row.warning === undefined).slice(0, limit)]
      }
      // A complete catalog answers every keystroke locally: no debounce, no round trip.
      const catalog = await agentCatalogFor(sessionId, signal)
      if (catalog?.complete) return pick(filterAgentCatalog(catalog.items, query, kind))
      return agentSearch.run(query, signal, async () => {
        // Re-read after the debounce, as the conversation source does above.
        if (!remote) return []
        return pick(unwrap(await remote.agentSearch(sessionId, { query, limit: 100, ...(kind ? { kind } : {}) }, signal)))
      })
    }, t, optionsFor('agents'), async (sessionId, id) => {
        if (!remote?.agentImport) throw new Error(t('agent.importUnavailable'))
        const importedId = unwrap(await remote.agentImport(sessionId, { id }))
        agentCatalogs.clear()
        ctx.uiWorkspace.openSession(importedId as SessionId)
      }, async (sessionId, id, span) => {
        if (!remote?.agentResume) throw new Error(t('agent.importUnavailable'))
        const summary = unwrap(await remote.agentResume(sessionId, { id }))
        const sessions = ctx.sessions as unknown as ISessions
        const actx = sessions.scope(sessionId)
        if (!actx || actx.bail(actx, 'slash/input-insert-text', { text: summary, span }) !== true) {
          throw new Error(t('agent.draftChanged'))
        }
      }, picker.agents, {
        status: async () => remote ? chatImportStatus.get() : undefined,
        upgrade: async () => {
          if (!remote) throw new Error(t('menu.updateDisconnected'))
          chatImportStatus.clear()
          const chatImport = unwrap(await remote.chatImportUpgradeInstall())
          chatImportStatus.set(chatImport)
          scope.set({ ...scope.getSnapshot(), chatImport, chatImportError: undefined })
          notices.show(t(`chatImport.${chatImport.state}`, { version: chatImport.version }))
        },
      })))
    if (live('drives')) {
      const source = createCloudDriveSource((query, signal, limit) =>
        driveSearch.run(query, signal, async () => {
        // Re-read after the debounce, as the two sources above do.
        if (!remote) return []
        return filterDriveCandidates(
          unwrap(await remote.driveSearch({ query, limit: 100 }, signal)),
          scope.getSnapshot().settings.enabledDriveMounts,
        ).slice(0, limit)
        }), t, optionsFor('drives'), () => {
        const chosen = scope.getSnapshot().settings.enabledDriveMounts
        return (scope.getSnapshot().openListMounts ?? []).some(mount => mount.enabled && (!chosen || chosen.includes('/') || chosen.includes(mount.name)))
      })
      activeDriveSource = source
      disposers.push(inputTriggers.registerSource(source))
    }
    if (live('plugins')) {
      disposers.push(inputTriggers.registerSource(createPluginSource(async (signal) => {
        const current = remote
        if (!current) return []
        return (await cachedList('plugins', signal, async loadSignal => unwrap(await current.localPlugins(loadSignal)))).filter(row =>
          (!picker.plugins.onlyLive || row.status === 'live') &&
          (picker.plugins.showDeepSeek || !row.name.toLowerCase().startsWith('@deepseek-ai/')))
      }, t, optionsFor('plugins'))))
    }
    // Groups other plugins registered: same limits, shortcuts and display policy as the built-in ones.
    groups.list().forEach((group, index) => {
      const settings = picker.groups?.[group.id] ?? defaultGroupSettings(group.order ?? 50 + index, group.aliases)
      if (!settings.enabled || !hostSourceLoaded(group.hostSource, loaded)) return
      for (const alias of [...(settings.shortcut ? settings.shortcut.split(',') : settings.aliases ?? []), group.id]) {
        const normalized = alias.trim().toLocaleLowerCase()
        if (normalized && !shortcuts[normalized]) shortcuts[normalized] = [group.id as PickerSource]
      }
      const options = { order: settings.order, limit: settings.limit, maxCandidates: settings.maxCandidates, shortcuts, displayMode: picker.displayMode, exactRows: picker.exactRows, updateMenu, guardMenuActions, references: menuQuery }
      try { disposers.push(inputTriggers.registerSource(withDisplayPolicy(group.create(options), options, t))) }
      catch (error) { ctx.logger?.warn?.(`reference group ${group.id} failed to register: ${message(error)}`) }
    })
    return disposers
  }
  const clearProvider = async (provider: ChatProvider): Promise<void> => {
    if (!remote) return
    try {
      const count = unwrap(await remote.clearProvider({ provider }))
      conversationCatalogs.clear()
      await refreshStorage(await loadStats())
      const current = scope.getSnapshot().browse
      if (current) await browse(current.query, current.provider, 0)
      notices.show(t('notice.cleared', { count }), { error: undefined })
    } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
  }
  applySources = (picker) => {
    const next = picker ?? defaultPickerSettings()
    document.documentElement.dataset.dshRefIconStyle = next.iconStyle
    if (next.iconColor === 'multi') document.documentElement.style.removeProperty('--dsh-ref-kubai-color')
    else document.documentElement.style.setProperty('--dsh-ref-kubai-color', next.iconColor)
    document.documentElement.toggleAttribute('data-dsh-ref-icon-multi', next.iconColor === 'multi')
    setKubaiIconColor(next.iconColor)
    recolorKubaiIcons()
    refreshKubaiChips()
    // Settings unrelated to the @ picker (for example Auto sync) use the
    // same save endpoint. Re-registering every input source for those saves
    // can dispose UI-owned registrations while the settings panel is still
    // rendering, leaving the panel blank. Only rebuild when picker behavior
    // actually changed.
    if (appliedPicker !== undefined && samePickerSettings(appliedPicker, next)) return
    for (const dispose of sourceDisposers) dispose()
    activeConversationSource = undefined
    activeDriveSource = undefined
    sourceDisposers = registerSources(next)
    appliedPicker = next
  }
  applySources(undefined)
  const reapplySources = () => {
    appliedPicker = undefined
    applySources?.(scope.getSnapshot().settings.picker)
  }
  ctx.effect(() => groups.subscribe(reapplySources), 'reference-anything.client.group-registry')
  ctx.effect(() => () => { for (const dispose of sourceDisposers) dispose(); delete document.documentElement.dataset.dshRefIconStyle; document.documentElement.style.removeProperty('--dsh-ref-kubai-color') }, 'reference-anything.client.sources')

  const save = async (settings: SettingsRecord): Promise<boolean> => {
    if (!remote || !settingsKnown) return false
    try {
      const agentsBefore = scope.getSnapshot().settings.enabledAgents
      const value = unwrap(await remote.settingsUpdate(settings))
      // Enabled agents, scope and directories decide what the catalogs hold.
      agentCatalogs.clear(); listCatalogs.clear(); menuQuery.clear(); conversationCatalogs.clear()
      applySources?.(value.picker)
      notices.show(t('notice.settingsSaved'), { settings: value, error: undefined })
      // An Agent that was off has never been counted.
      if (value.enabledAgents.some(agent => !agentsBefore.includes(agent))) void refreshAgentStats()
      return true
    } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }); return false }
  }
  const setSetupStep = (setupStep: SetupStage) => { scope.set({ ...scope.getSnapshot(), setupStep }) }
  const clearRemoteMissing = async (): Promise<void> => {
    if (!remote) return
    try {
      const count = unwrap(await remote.clearRemoteMissing())
      conversationCatalogs.clear()
      await refreshStorage(await loadStats())
      const current = scope.getSnapshot().browse
      if (current) await browse(current.query, current.provider, 0)
      const { storage, settings } = scope.getSnapshot()
      // The Host deletes every mark it can trust, so what is still marked was kept.
      const kept = storage?.remoteMissing ?? 0
      const error = kept === 0 ? undefined
        : t('manage.missingKept', { count: kept }) + (settings.syncHistoryDays === null ? '' : t('manage.missingKeptHistoryDays'))
      if (count === 0 && error) scope.set({ ...scope.getSnapshot(), error, notice: undefined })
      else notices.show(t('notice.cleared', { count }), { error })
    } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
  }
  const clearOldAccounts = async (): Promise<void> => {
    if (!remote) return
    try {
      const count = unwrap(await remote.clearOldAccounts())
      conversationCatalogs.clear()
      await refreshStorage(await loadStats())
      const current = scope.getSnapshot().browse
      if (current) await browse(current.query, current.provider, 0)
      notices.show(t('notice.cleared', { count }), { error: undefined })
    } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
  }
  ctx.effect(() => () => { notices.dispose() }, 'reference-anything.client.settings-notice')
  /** Start a job and follow it in the snapshot; rejects when it could not start. */
  const beginSync = async (providers: ChatProvider[], mode: 'incremental' | 'full'): Promise<string> => {
    if (!remote) throw new Error(t('menu.updateDisconnected'))
    const jobId = currentJob = unwrap(await remote.syncStart({ providers, mode }))
    const initial: SyncStatus = {
      jobId, status: 'running', providers, completed: 0, total: 0,
      providerProgress: providers.map(provider => ({ provider, phase: 'listing', completed: 0, total: 0 })),
    }
    scope.set({ ...scope.getSnapshot(), sync: initial, error: undefined, notice: undefined })
    void activeConversationSource?.refreshCachedMenu()
    pollFailures = 0
    if (poll) clearInterval(poll); poll = setInterval(() => { void pollJob() }, 1_000)
    return jobId
  }
  const startSync = async (providers: ChatProvider[], mode: 'incremental' | 'full'): Promise<void> => {
    if (!remote) return
    try { await beginSync(providers, mode); await pollJob() }
    catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
  }
  /** Resolve with the first snapshot value `read` accepts. */
  const settled = <V,>(read: (state: SettingsSnapshot) => { value: V } | undefined): Promise<V> => new Promise(resolve => {
    let stop: (() => void) | undefined
    let found = false
    const look = () => {
      const result = found ? undefined : read(scope.getSnapshot())
      if (result) { found = true; stop?.(); resolve(result.value) }
    }
    stop = scope.subscribe(look)
    look()
    if (found) stop()
  })
  /** Run the setup steps with the operations of the mounted Host. */
  const runSetup = (stage: (value: SetupStage) => void) => {
    const activeRemote = remote
    if (!activeRemote) throw new Error(t('menu.updateDisconnected'))
    return runSetupSequence({
      health: () => scope.getSnapshot().health,
      refresh,
      discoverOpenCli: async () => unwrap(await activeRemote.discoverOpenCli()),
      selectOpenCli: async executable => {
        const settings = scope.getSnapshot().settings
        unwrap(await activeRemote.settingsUpdate({ ...settings, opencliPath: executable }))
      },
      installOpenCli: async () => { unwrap(await activeRemote.installOpenCli()) },
      installAdapter: async () => { unwrap(await activeRemote.installAdapter()) },
      restartDaemon: async () => { unwrap(await activeRemote.restartDaemon()) },
      stage,
    })
  }
  let lastChange: Promise<unknown> = Promise.resolve()
  /** Edit the settings the Host has now, one edit after another, so two quick edits cannot undo each other. */
  const changeSettings = (edit: (settings: SettingsRecord) => SettingsRecord): Promise<void> => {
    const run = lastChange.then(async () => {
      if (!remote) throw new Error(t('menu.updateDisconnected'))
      const value = unwrap(await remote.settingsUpdate(edit(unwrap(await remote.settingsGet()))))
      agentCatalogs.clear(); listCatalogs.clear(); menuQuery.clear(); conversationCatalogs.clear()
      applySources?.(value.picker)
      scope.set({ ...scope.getSnapshot(), settings: value })
      void activeConversationSource?.refreshCachedMenu()
    })
    lastChange = run.catch(() => undefined)
    return run
  }
  const connector = createChatConnector({
    setup: async stage => {
      const health = await runSetup(stage)
      if (!health) throw new Error(scope.getSnapshot().error ?? t('settings.setupIncomplete'))
      return health
    },
    probe: async () => {
      if (!remote) return undefined
      const health = unwrap(await remote.quickHealth(AbortSignal.timeout(15_000)))
      scope.set({ ...scope.getSnapshot(), health })
      return health
    },
    signIn: async provider => {
      if (!remote) throw new Error(t('menu.updateDisconnected'))
      const settings = unwrap(await remote.tokenConnect({ provider: provider as 'qwen' | 'qianwen' | 'doubao', disconnect: false }))
      scope.set({ ...scope.getSnapshot(), settings })
    },
    sync: async (providers, progress) => {
      // The panel follows one job at a time; let a running one finish first.
      await settled(state => state.sync?.status === 'running' ? undefined : { value: undefined })
      const jobId = await beginSync(providers, 'incremental')
      void pollJob()
      return settled(({ sync }) => {
        if (sync?.jobId !== jobId) return { value: undefined }
        progress(sync)
        return sync.status === 'running' ? undefined : { value: sync }
      })
    },
    enable: provider => changeSettings(settings => {
      const picker = settings.picker ?? defaultPickerSettings()
      return {
        ...settings, enabledProviders: [...new Set([...settings.enabledProviders, provider])],
        ...(picker.conversations.enabled ? {} : { picker: { ...picker, conversations: { ...picker.conversations, enabled: true } } }),
      }
    }),
  })
  type ComposerScope = ClientContext & { bail(subject: unknown, event: string, request: unknown): unknown }
  const mainSession = (): { id: SessionId; scope: ComposerScope } | undefined => {
    const row = Object.entries(sessions.list.getSnapshot().byId).find(([, value]) => ((value as { retainedBy?: { mainView?: number } }).retainedBy?.mainView ?? 0) > 0)
    const actx = row && sessions.scope(row[0] as SessionId)
    return actx ? { id: row[0] as SessionId, scope: actx as unknown as ComposerScope } : undefined
  }
  /** The composer on screen. Without a conversation DSH opens an empty one, as its own button does; without a project it cannot. */
  const openComposer = async () => {
    let found = mainSession()
    if (!found) {
      ctx.uiWorkspace.startSession()
      for (let waited = 0; !found && waited < COMPOSER_WAIT_MS; waited += 50) { await delay(50); found = mainSession() }
    }
    if (!found) return undefined
    const { scope: actx } = found
    const draft = draftStoreOf(inputTriggers.sessionOf(actx))
    return { openMenu: async () => {
      await delay(50)
      document.querySelector<HTMLElement>('[data-composer-input]')?.focus()
      await delay(50)
      const { text, draftRev } = draft.getSnapshot()
      // Typing `@` is what opens the menu, so put it where typing would: after a space, and never twice.
      const again = /(?:^|\s)@$/u.test(text)
      const span = { start: again ? text.length - 1 : text.length, end: text.length, draftRev }
      return actx.bail(actx, 'slash/input-insert-text', { text: again || text === '' || /\s$/u.test(text) ? '@' : ' @', span }) === true
    } }
  }
  firstRun = createFirstRun({
    t, state: scope, guide, connector, change: changeSettings, composer: openComposer,
    agentsCounted: () => agentsCounted ?? refreshAgentStats(),
  })
  ctx.effect(() => () => { firstRun?.dispose() }, 'reference-anything.client.first-run')
  // The host shows one onboarding step at a time, over an empty conversation only; ours comes after its own.
  ctx.effect(() => {
    let registered = false
    const register = () => {
      if (registered || !guideDue(guide.getSnapshot())) return
      registered = true
      ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
        name: 'settings.onboarding', id: 'reference-anything', order: 100, locale: REFERENCE_ANYTHING_NS,
      }, firstRun!.Step))
    }
    register()
    return guide.subscribe(register)
  }, 'reference-anything.client.onboarding')
  const runOpenListOperation = async (state: 'downloading' | 'upgrade', call: () => ReturnType<ReferenceAnythingRemoteFace['openListInstall']>): Promise<void> => {
    const previous = scope.getSnapshot().openList
    openListFailure()
    scope.set({ ...scope.getSnapshot(), openList: { state, installed: previous?.installed ?? false, supportsRollback: previous?.supportsRollback ?? false, upgradeAvailable: previous?.upgradeAvailable ?? false, ...(previous?.newerVersion === undefined ? {} : { newerVersion: previous.newerVersion }), ...(previous?.mode === undefined ? {} : { mode: previous.mode }), ...(previous?.version === undefined ? {} : { version: previous.version }) } })
    const pollStatus = setInterval(() => { void refreshOpenList() }, 2_000)
    try { unwrap(await call()) } catch (error) { openListFailure(error) } finally { clearInterval(pollStatus); await refreshOpenList() }
  }
  const shownReleases = new Set<string>()
  const ReferenceSettings = (props: Parameters<typeof ConversationSettings>[0]) => {
    const installation = newInstallation(useSyncExternalStore(guide.subscribe, guide.getSnapshot))
    return createElement(ConversationSettings, {
      ...props,
      // The settings panel is a dialog itself: close it first, so the guide is not opened underneath.
      ...({ openGuide: () => { props.close(); firstRun?.open() } } as object),
      releaseIntro: (trigger: (open: (() => void) | undefined) => ReactNode) => createElement(SettingsReleaseIntro, { trigger, useScope: props.useScope, shown: shownReleases, newInstallation: installation, install: installPackageUpdate, t: props.t, locale: ctx.locale }),
    })
  }
  // Recommendation pills above the composer: recent outside conversations
  // whose titles match the draft. Sources follow their sub-plugins exactly as
  // the @ groups do; only list metadata is fetched, never a body.
  const recall = createCandidateRecall()
  const suggesters = new Map<string, SuggestionBarProps['suggest']>()
  /** Which sources feed the pills right now, and the cache key for that set; undefined when none is live. */
  const candidateSources = (sessionId: string): { key: string; fetchers: CandidateFetcher[] } | undefined => {
    const current = remote
    if (!current) return undefined
    const { settings, loadedSources } = scope.getSnapshot()
    const picker = settings.picker ?? defaultPickerSettings()
    const live = (group: PickerSource) => picker[group].enabled && hostSourceLoaded(HOST_GROUPS[group]?.source, loadedSources)
    const fetchers: CandidateFetcher[] = []
    if (live('conversations')) fetchers.push(async fetchSignal => {
      const enabled = new Set(settings.enabledProviders)
      const catalog = await conversationCatalog(fetchSignal)
      const recent = catalog ? catalog.items.slice(0, 100) : unwrap(await current.search({ query: '', limit: 100 }, fetchSignal))
      return recent.filter(row => enabled.has(row.provider)).map(row => {
        const insert = conversationRowInsert(row)
        return { key: `chat:${row.uriId}`, title: row.title.trim() || 'Untitled', sourceLabel: insert.label.split('·')[0]!, logo: { provider: row.provider }, updatedAt: Date.parse(row.updatedAt), insert }
      })
    })
    if (live('agents')) fetchers.push(async fetchSignal => filterAgentCandidates(unwrap(await current.agentSearch(sessionId, { query: '', limit: 100 }, fetchSignal)), settings.enabledAgents)
      .flatMap(row => {
        const insert = agentRowInsert(row)
        return insert ? [{ key: `agent:${row.referenceId ?? row.id}`, title: row.label.trim() || 'Untitled', sourceLabel: row.provider || row.kind, ...((ALL_LOCAL_AGENTS as readonly string[]).includes(row.kind) ? { logo: { agent: row.kind as LocalAgent } } : {}), ...(row.updatedAt === undefined ? {} : { updatedAt: row.updatedAt }), insert }] : []
      }))
    if (!fetchers.length) return undefined
    return { key: JSON.stringify([agentCatalogKey(sessions, sessionId), live('conversations'), live('agents'), settings.enabledProviders, settings.enabledAgents]), fetchers }
  }
  const suggesterFor = (sessionId: string): SuggestionBarProps['suggest'] => {
    const known = suggesters.get(sessionId)
    if (known) return known
    const suggest: SuggestionBarProps['suggest'] = async (draft, skip, signal, onLater) => {
      if (draft.replace(/\s+/gu, '').length < MIN_DRAFT_CHARS) return []
      const sources = candidateSources(sessionId)
      if (!sources) return []
      const rank = (rows: readonly SuggestionCandidate[]) => rankSuggestions(draft, rows, { now: Date.now(), skip })
      return rank(await recall.recall(sources.key, sources.fetchers, signal, onLater && (rows => onLater(rank(rows)))))
    }
    suggesters.set(sessionId, suggest)
    return suggest
  }
  ctx.effect(() => restoreDraftTracking, 'reference-anything.client.draft-tracking')
  // Registered even while the pills are hidden: this is what starts the draft tracking the first-run guide reads.
  ;(ctx.slots as unknown as { inject(name: string, register: () => unknown): void }).inject('conversation.input.dock', () => (ctx.slots as unknown as {
    register(config: { name: string; id: string; order: number; locale: string; inject: (sessionId: SessionId) => unknown }, component: typeof SuggestionBar): unknown
  }).register({
    name: 'conversation.input.dock', id: 'reference-anything-suggestions', order: 90, locale: REFERENCE_ANYTHING_NS,
    inject: (sessionId) => {
      const actx = sessions.scope(sessionId) as unknown as ClientContext & { bail(subject: unknown, event: string, request: unknown): unknown } | undefined
      if (actx === undefined) throw new Error(`reference-anything: session "${String(sessionId)}" resolved no scope`)
      const controller = inputTriggers.sessionOf(actx)
      return {
        sessionId: String(sessionId), draft: draftStoreOf(controller), menu: controller.menu, suggest: suggesterFor(String(sessionId)), t,
        prefetch: () => { const sources = candidateSources(String(sessionId)); if (sources) recall.prefetch(sources.key, sources.fetchers) },
        // shortcut: the same scoped event the trigger controller fires for a menu pick; DSH 0.2.x has no public insert API.
        insert: (candidate, draft) => {
          const end = draft.text.length
          return actx.bail(actx, 'slash/input-insert-reference', { reference: candidate.insert, span: { start: end, end, draftRev: draft.draftRev } }) === true
        },
      } satisfies Omit<SuggestionBarProps, 'insert'> & { insert: SuggestionBarProps['insert'] }
    },
  }, SUGGESTIONS_VISIBLE ? SuggestionBar : HiddenSuggestionBar))

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'reference-anything', order: 56, label: () => t('settings.title'), locale: REFERENCE_ANYTHING_NS,
    inject: () => ({
      hooks: { scope }, close: () => undefined, save, sync: startSync, refresh, quickRefreshOnOpen: async () => { await refreshLoadedSources(); await quickRefreshOnOpen() },
      tokenConnect: async (provider: 'deepseek' | 'kimi' | 'qwen' | 'qianwen' | 'doubao', disconnect: boolean) => {
        if (!remote) return
        try {
          unwrap(await remote.tokenConnect({ provider, disconnect }))
          // Its reply holds only the Web-chat source's own settings. Kept here, the next save
          // would write its missing menu and Agent choices back as defaults.
          const settings = unwrap(await remote.settingsGet())
          scope.set({ ...scope.getSnapshot(), settings, error: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) }
      },
      browse, deleteConversation, clearProvider, clearRemoteMissing, clearOldAccounts, refreshStats,
      refreshOpenList, retryOpenList: async () => { openListFailure(); await refreshOpenList() }, refreshChatImport,
      upgradeChatImport: async () => {
        try {
          if (!remote) throw new Error(t('menu.updateDisconnected'))
          scope.set({ ...scope.getSnapshot(), chatImportError: undefined })
          const chatImport = unwrap(await remote.chatImportUpgradeInstall())
          scope.set({ ...scope.getSnapshot(), chatImport, chatImportError: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), chatImportError: message(error) }) }
      },
      pickAgentDirectory: async (agent: LocalAgent) => {
        const path = await pickDirectoryWithError(ctx.uiWorkspace, error => { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) })
        if (!path) return
        const settings = scope.getSnapshot().settings
        // Pointing at a folder is asking for that Agent, and an Agent that is off is not scanned.
        if (await save({ ...settings, agentDirectories: { ...(settings.agentDirectories ?? {}), [agent]: path }, enabledAgents: [...new Set([...settings.enabledAgents, agent])] })) await refreshAgentStats()
      },
      pickCloudDriveDownloadDirectory: () => pickDirectoryWithError(ctx.uiWorkspace, error => {
        scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined })
      }),
      setGroupPlugin,
      registeredGroups: () => groups.list().map(group => ({ id: group.id, label: group.label, order: group.order, aliases: group.aliases })),
      // Hosts before StartSessionOptions open a blank chat and ignore the prompt.
      writeSource: () => {
        const workspace = ctx.uiWorkspace as unknown as { startSession(workspaceId?: undefined, options?: { prompt: string; whenDraftExists: 'replace' }): void }
        workspace.startSession(undefined, { prompt: t('settings.writeSourcePrompt'), whenDraftExists: 'replace' })
      },
      openCloudDriveDownloadDirectory: async () => {
        try { if (remote) unwrap(await remote.openDownloadDirectory()) }
        catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      openListInstall: async () => { if (!remote) return; await runOpenListOperation('downloading', () => remote!.openListInstall()) },
      openListUpgrade: async (rollback = false) => { if (!remote) return; await runOpenListOperation(!rollback && scope.getSnapshot().openList?.upgradeAvailable ? 'upgrade' : 'downloading', () => remote!.openListUpgrade({ rollback })) },
      openListConnectExternal: async (input: { endpoint: string; username?: string; password?: string; token?: string }) => { if (!remote) return; openListFailure(); try { unwrap(await remote.openListConnectExternal(input)); await refreshOpenList() } catch (error) { openListFailure(error); throw error } },
      openListDisconnect: async () => { if (!remote) return; openListFailure(); try { unwrap(await remote.openListDisconnect()); await refreshOpenList() } catch (error) { openListFailure(error); throw error } },
      openListCreateMount: async (input: { id?: string; mountPath: string; driver: string; addition: Record<string, unknown> }) => { if (!remote) return; openListFailure(); try { unwrap(await remote.openListCreateMount(input)) } catch (error) { openListFailure(error); throw error } finally { await refreshOpenList() } },
      openListDisableMount: async (id: string, disabled = true) => { if (!remote) return; openListFailure(); try { unwrap(await remote.openListDisableMount({ id, disabled })) } catch (error) { openListFailure(error); throw error } finally { await refreshOpenList() } },
      openListRemoveMount: async (id: string) => { if (!remote) return; openListFailure(); try { unwrap(await remote.openListRemoveMount({ id })) } catch (error) { openListFailure(error); throw error } finally { await refreshOpenList() } },
      openListReindex: async (id: string) => { if (!remote) return { supported: false }; openListFailure(); try { const result = unwrap(await remote.openListReindex({ id })); await refreshOpenList(); return result } catch (error) { openListFailure(error); return { supported: false } } },
      checkUpdate: async () => {
        try {
          if (!remote) return
          const update = unwrap(await remote.checkUpdate())
          notices.show(update.updateAvailable ? t('notice.updateAvailable', { version: update.latestVersion }) : t('notice.upToDate', { version: update.currentVersion }), { update, error: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      installUpdate: async () => {
        try { await installPackageUpdate() }
        catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      setupAll: async (extensionPageOpened: boolean) => {
        if (!remote) return
        try {
          scope.set({ ...scope.getSnapshot(), error: undefined, notice: undefined, setupStep: 'checking' })
          const health = await runSetup(setSetupStep)
          if (!health?.version || !health.opencliCompatible) throw new Error(t('settings.opencliStillUnavailable'))
          if (setupReady(health)) {
            notices.show(t('notice.setupComplete'), { error: undefined, setupStep: 'complete' })
          } else if (health?.extensionConnected && !health.connectivityOk) {
            scope.set({ ...scope.getSnapshot(), error: t('settings.connectivityStillUnavailable'), notice: undefined, setupStep: undefined })
          } else if (!health?.extensionConnected) {
            notices.show(extensionPageOpened ? t('notice.oneClickSetup') : t('notice.extensionStoreBlocked'), { error: undefined, setupStep: 'extension' })
          } else {
            scope.set({ ...scope.getSnapshot(), error: t('settings.setupIncomplete'), notice: undefined, setupStep: undefined })
          }
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), setupStep: undefined }) }
      },
      discoverOpenCli: async () => {
        try {
          if (!remote) return
          const discovery = unwrap(await remote.discoverOpenCli())
          if (!discovery.found) throw new Error(discovery.error || t('settings.opencliNotFound'))
          const settings = scope.getSnapshot().settings
          unwrap(await remote.settingsUpdate({ ...settings, opencliPath: discovery.executable }))
          await refresh()
          notices.show(t('notice.opencliFound', { version: discovery.version }), { error: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      installOpenCli: async () => {
        try {
          if (!remote) return
          const discovery = unwrap(await remote.installOpenCli())
          await refresh()
          const health = scope.getSnapshot().health
          if (!health?.version || !health.opencliCompatible) throw new Error(t('settings.opencliStillUnavailable'))
          notices.show(t('notice.opencliInstalled', { version: discovery.version }), { error: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      useProfile: async (profile: string) => {
        try {
          if (!remote) return
          const settings = scope.getSnapshot().settings
          unwrap(await remote.settingsUpdate({ ...settings, profile }))
          await refresh()
          const health = scope.getSnapshot().health
          if (!health?.extensionConnected) throw new Error(t('settings.profileStillUnavailable'))
          notices.show(t('notice.profileSelected'), { error: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      install: async () => {
        try {
          if (!remote) return
          unwrap(await remote.installAdapter()); await refresh()
          const health = scope.getSnapshot().health
          if (!health?.pluginInstalled || !health.adapterCompatible) throw new Error(t('settings.adapterStillUnavailable'))
          notices.show(t('notice.adapterInstalled'), { error: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      restartDaemon: async () => {
        try {
          if (!remote) return
          unwrap(await remote.restartDaemon()); await refresh()
          const health = scope.getSnapshot().health
          if (!health?.daemonRunning || health.daemonStale) throw new Error(t('settings.daemonStillUnavailable'))
          notices.show(t('notice.daemonRestarted'), { error: undefined })
        } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error), notice: undefined }) }
      },
      cancel: async () => { try { if (remote && currentJob) unwrap(await remote.syncCancel({ jobId: currentJob })); await pollJob() } catch (error) { scope.set({ ...scope.getSnapshot(), error: message(error) }) } },
    } as never),
  }, ReferenceSettings))
}

const delay = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })

/** Reject when a request gets no answer at all in time; a late answer is dropped. */
async function answered<T>(request: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([request, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('DSH did not answer in time')) }, timeoutMs) })])
  } finally { clearTimeout(timer) }
}

function message(error: unknown): string { return error instanceof Error ? error.message : String(error) }








