import type { ChatImportCompatibility } from '../chat-import-compatibility.ts'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Button, Checkbox, Input, Menu, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import Sortable from 'sortablejs'
import { ALL_PROVIDERS, ALL_LOCAL_AGENTS, READABLE_LOCAL_AGENTS, LOCAL_AGENT_LABEL, defaultGroupSettings, defaultPickerSettings, pickerSourceSchema, type ChatProvider, type LocalAgent, type PickerSettings, type PickerSource, type PickerSourceSettings, type SettingsRecord } from '../wire.ts'
import { syncProgressFraction, type AgentStats, type BrowsePage, type BrowserProfile, type Health, type OpenListDriver, type OpenListMount, type OpenListStatus, type PackageUpdateStatus, type ProviderStats, type StorageStats, type SyncStatus } from './remote.ts'
import { AgentLogo, KUBAI_COLOR_PRESETS, PickerSourceLogo, ProviderLogo } from './provider-icons.tsx'
import { type REFERENCE_ANYTHING_NS } from './locale.ts'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { openCliStateDetail, daemonStateDetail, adapterStateDetail, extensionStateDetail, OPENCLI_EXTENSION_STORE_URL, OPENCLI_RELEASES_URL, openExtensionStore, setupReady, type SetupStage } from './health.ts'
import { REFERENCE_ANYTHING_LOGO } from './logo.ts'
import { HOST_GROUPS, hostSourceLoaded } from './source-registry.ts'

/** Current query/filter/page of the "Manage synced conversations" list, plus its last fetched page. */
export interface BrowseState { query: string; provider?: ChatProvider; offset: number; page?: BrowsePage }
export interface SettingsSnapshot { loadedSources?: readonly string[]; chatImport?: ChatImportCompatibility; chatImportError?: string; settings: SettingsRecord; health?: Health; update?: PackageUpdateStatus; profiles?: readonly BrowserProfile[]; stats?: readonly ProviderStats[]; agentStats?: readonly AgentStats[]; pluginCount?: number; dshSessionCount?: number; storage?: StorageStats; sync?: SyncStatus; openList?: OpenListStatus; openListDrivers?: readonly OpenListDriver[]; openListMounts?: readonly OpenListMount[]; error?: string; notice?: string; loading?: boolean; browse?: BrowseState; setupStep?: SetupStage }
export interface SettingsInjected {
  hooks: { scope: ObservableSnapshot<SettingsSnapshot> }
  save(value: SettingsRecord): Promise<boolean | void>
  sync(providers: ChatProvider[], mode: 'incremental' | 'full'): Promise<void>
  tokenConnect?(provider: 'deepseek' | 'kimi' | 'qwen' | 'qianwen' | 'doubao', disconnect: boolean): Promise<void>
  cancel(): Promise<void>
  refresh(): Promise<void>
  refreshOpenList?(polling?: boolean): Promise<void>
  quickRefreshOnOpen?(): Promise<void>
  setupAll(extensionPageOpened: boolean): Promise<void>
  discoverOpenCli(): Promise<void>
  installOpenCli(): Promise<void>
  useProfile(profile: string): Promise<void>
  install(): Promise<void>
  restartDaemon(): Promise<void>
  refreshChatImport?(): Promise<void>
  upgradeChatImport?(): Promise<void>
  checkUpdate(): Promise<void>
  installUpdate(): Promise<void>
  browse(query: string, provider: ChatProvider | undefined, offset: number): Promise<void>
  deleteConversation(uriId: string): Promise<void>
  clearProvider(provider: ChatProvider): Promise<void>
  clearRemoteMissing?: () => Promise<void>
  clearOldAccounts?: () => Promise<void>
  refreshStats(): Promise<void>
  openListInstall?(): Promise<void>
  openListUpgrade?(rollback?: boolean): Promise<void>
  openListConnectExternal?(input: { endpoint: string; username?: string; password?: string; token?: string }): Promise<void>
  openListDisconnect?(): Promise<void>
  openListCreateMount?(input: { id?: string; mountPath: string; driver: string; addition: Record<string, unknown> }): Promise<void>
  openListDisableMount?(id: string, disabled?: boolean): Promise<void>
  openListRemoveMount?(id: string): Promise<void>
  openListReindex?(id: string): Promise<{ supported: boolean; reason?: string }>
  pickCloudDriveDownloadDirectory?(): Promise<string | null>
  pickAgentDirectory?(agent: LocalAgent): Promise<void>
  openCloudDriveDownloadDirectory?(): Promise<void>
  /** Switch the plugin row behind a built-in group; false when the plugin manager is unavailable. */
  setGroupPlugin?(group: string, enabled: boolean): Promise<boolean>
  /** Groups other plugins registered in the `@` menu. */
  registeredGroups?(): ReadonlyArray<{ id: string; label: string; order?: number; aliases?: readonly string[] }>
  /** Open a new chat that starts the `reference-source-author` skill. */
  writeSource?(): void
}

function SettingsDisclosure({ title, description, open, onToggle, children, className = '' }: { title: ReactNode; description: ReactNode; open: boolean; onToggle: () => void; children: ReactNode; className?: string }) {
  const detailsId = useId()
  return <section className={`setCard dsh_ref_collapsible ${open ? 'setCardOpen' : ''} ${className}`} data-open={open ? 'true' : undefined}>
    <Button className="setHeader dsh_ref_collapsible_head" type="button" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>
      <span className="setHeadText dsh_ref_collapsible_text"><span className="setName dsh_ref_collapsible_title">{title}</span><span className="setDesc dsh_ref_collapsible_description">{description}</span></span><span className="setChevron dsh_ref_collapsible_chevron" aria-hidden="true"/>
    </Button>
    <div className="setBody dsh_ref_collapsible_body" id={detailsId} hidden={!open}>{children}</div>
  </section>
}

function DshSwitch({ checked, onChange, label, disabled = false, className = '' }: { checked: boolean; onChange(next: boolean): void; label: string; disabled?: boolean; className?: string }) {
  return <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} className={className} />
}

/**
 * Rim light ported from BoardUI's composer-loader (MIT): a gradient band of SVG stroke dashes
 * orbiting the card's rounded rect at three scales — crisp line, tight glow, inward bloom.
 * Colours come from CSS (--dsh-ref-rim-0..3) so they follow the Kubai main colour.
 */
function RimLight({ speed = 4.5, arc = 120, line = 2.5, bloom = 16 }: { speed?: number; arc?: number; line?: number; bloom?: number }) {
  const id = `dsh-ref-rim-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const ref = useRef<HTMLSpanElement>(null)
  const [box, setBox] = useState({ w: 640, h: 80, r: 12 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setBox({ w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight), r: parseFloat(getComputedStyle(el).borderBottomLeftRadius) || 0 })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const band = (arc / 360) * 100
  const corner = Math.min(box.r, box.w / 2, box.h / 2)
  const perimeter = Math.max(1, 2 * (box.w + box.h) - 8 * corner + 2 * Math.PI * corner)
  const stroke = (width: number, blur: number, opacity: number, dash: number, backPx: number) => {
    const phase = dash - band + (backPx * 100) / perimeter
    return <rect x={0} y={0} width={box.w} height={box.h} rx={corner} pathLength={100} fill="none" stroke={`url(#${id})`} strokeWidth={width} strokeLinecap="round" strokeDasharray={`${dash} ${100 - dash}`} className="dsh_ref_rim_rect" filter={`url(#${id}-b${String(blur).replace('.', '_')})`} style={{ opacity, animationDuration: `${speed}s`, animationDelay: `${(phase * speed) / 100}s` }} />
  }
  return <span ref={ref} aria-hidden="true" className="dsh_ref_rim_light">
    <svg width="100%" height="100%" viewBox={`0 0 ${box.w} ${box.h}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="0"><stop offset="0%" className="dsh_ref_rim_c0" /><stop offset="30%" className="dsh_ref_rim_c1" /><stop offset="70%" className="dsh_ref_rim_c2" /><stop offset="100%" className="dsh_ref_rim_c3" /></linearGradient>
        {[14, 6, 0.5].map(radius => <filter key={radius} id={`${id}-b${String(radius).replace('.', '_')}`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation={radius} /></filter>)}
      </defs>
      {stroke(bloom * 2, 14, 0.3, band * 0.9, bloom + 16)}
      {stroke(line * 3.2, 6, 0.8, band * 0.95, 10)}
      {stroke(line, 0.5, 1, band, 0)}
    </svg>
  </span>
}

function DshMenuSelect({ value, options, onChange, ariaLabel, disabled = false }: { value: string; options: readonly { value: string; label: string }[]; onChange(value: string): void; ariaLabel?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const selected = options.find(option => option.value === value) ?? options[0]
  return <Menu
    className="dsh_ref_official_menu"
    portal
    listClassName="dsh_ref_select_menu"
    open={open}
    anchor={<Button type="button" className="dsh_ref_menu_trigger" aria-label={ariaLabel} aria-expanded={open} disabled={disabled} onClick={() => { setOpen(current => !current) }}><span>{selected?.label ?? ''}</span><span className="dsh_ref_menu_chevron" aria-hidden="true" /></Button>}
    items={options.map(option => ({ id: option.value, label: option.label }))}
    selectedId={value}
    onSelect={next => { onChange(next); setOpen(false) }}
    onClose={() => { setOpen(false) }}
  />
}
type T = TranslateNS<typeof REFERENCE_ANYTHING_NS>
type SettingsProps = Omit<PropsRuntime<'settings.section'>, 'useSessionPendingInteraction' | 'useSessions'> & InjectFace<SettingsInjected> & { t: T; releaseIntro?: ReactNode }
const PROVIDERS: ChatProvider[] = ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi', 'qwen', 'qianwen', 'doubao']
/** Keystrokes to ride out before a typed filter re-queries the Host. */
const SEARCH_DEBOUNCE_MS = 300
/** Rows fetched per page in the "Manage synced conversations" list. */
export const PAGE_SIZE = 20
/**
 * How often the panel re-reads provider statistics while it is open.
 *
 * A background auto-sync belongs to no job this tab is polling, so without
 * this the provider cards and the managed list sit stale until the user
 * presses Recheck.
 */
const STATS_POLL_MS = 30_000
export const PROVIDER_LABEL: Record<ChatProvider, string> = {
  chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek', grok: 'Grok', kimi: 'Kimi', qwen: 'Qwen', qianwen: '千问', doubao: '豆包',
}
const PICKER_SOURCES: ReadonlyArray<{ id: PickerSource; label: keyof typeof SOURCE_KEYS }> = [
  { id: 'commands', label: 'commands' },
  { id: 'skills', label: 'skills' },
  { id: 'files', label: 'files' },
  { id: 'sessions', label: 'sessions' },
  { id: 'agents', label: 'agents' },
  { id: 'drives', label: 'drives' },
  { id: 'conversations', label: 'conversations' },
  { id: 'plugins', label: 'plugins' },
]
const DEFAULT_PICKER_SHORTCUTS: Readonly<Record<PickerSource, string>> = {
  commands: 'command', skills: 'skill', files: 'file', sessions: 'session',
  agents: 'agent', conversations: 'chat', drives: 'drive', plugins: 'plugin',
}
const SOURCE_KEYS = { commands: 'source.commands', skills: 'source.skills', files: 'source.files', sessions: 'source.sessions', agents: 'source.agents', conversations: 'source.conversations', drives: 'source.drives', plugins: 'source.plugins' } as const
const SOURCE_ALIAS_GROUPS: Partial<Record<PickerSource, readonly string[]>> = { conversations: ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi', 'qwen', 'qianwen', 'doubao'], agents: ALL_LOCAL_AGENTS, drives: [] }
function SourceAliasIcon({ source, keyName }: { source: PickerSource; keyName: string }) {
  if (source === 'conversations' && ALL_PROVIDERS.includes(keyName as ChatProvider)) return <ProviderLogo provider={keyName as ChatProvider} />
  if (source === 'agents' && ALL_LOCAL_AGENTS.includes(keyName as LocalAgent)) return <AgentLogo agent={keyName as LocalAgent} />
  return <PickerSourceLogo kind="drive" />
}
const GITHUB_REPOSITORY_URL = 'https://github.com/Chael-Chael/dsh-reference-anything'
export function ConversationSettings({ useScope, save, sync, tokenConnect, cancel, refresh, refreshOpenList = async () => undefined, quickRefreshOnOpen, setupAll, discoverOpenCli, installOpenCli, useProfile, install, restartDaemon, checkUpdate, installUpdate, refreshChatImport, upgradeChatImport, browse, deleteConversation, clearProvider, clearRemoteMissing, clearOldAccounts, refreshStats, openListInstall = async () => undefined, openListUpgrade = async () => undefined, openListConnectExternal = async () => undefined, openListDisconnect = async () => undefined, openListCreateMount = async () => undefined, openListDisableMount = async () => undefined, openListRemoveMount = async () => undefined, openListReindex = async () => ({ supported: false }), pickCloudDriveDownloadDirectory, pickAgentDirectory, openCloudDriveDownloadDirectory, setGroupPlugin, registeredGroups, writeSource, close, releaseIntro, t }: SettingsProps) {
  const state = useScope(value => value)
  const settings = state.settings
  const picker = settings.picker ?? defaultPickerSettings()
  const loaded = state.loadedSources
  /** Built-in groups and the ones other plugins registered, in one list. */
  const extraGroups = registeredGroups?.() ?? []
  const groupRows: ReadonlyArray<{ id: string; builtin?: PickerSource; label: string; detail: string }> = [
    ...PICKER_SOURCES.map(row => ({ id: row.id, builtin: row.id, label: t(SOURCE_KEYS[row.label]), detail: t(`source.${row.label}Detail` as never) })),
    ...extraGroups.map(group => ({ id: group.id, label: group.label, detail: '' })),
  ]
  const groupSettings = (id: string): PickerSourceSettings => {
    if ((pickerSourceSchema.options as readonly string[]).includes(id)) return picker[id as PickerSource]
    const index = extraGroups.findIndex(group => group.id === id)
    return picker.groups?.[id] ?? defaultGroupSettings(extraGroups[index]?.order ?? 50 + index, extraGroups[index]?.aliases)
  }
  /** A host-backed group is on only while its plugin row is loaded. */
  // Loading or unloading a plugin row reloads the Host (seconds). The switch
  // moves at once and shows progress until the Host reports the new roster.
  const [pendingGroups, setPendingGroups] = useState<Readonly<Record<string, boolean>>>({})
  const groupOn = (id: string) => pendingGroups[id] ?? (groupSettings(id).enabled && hostSourceLoaded(HOST_GROUPS[id]?.source, loaded))
  const sectionLoaded = (group: string) => hostSourceLoaded(HOST_GROUPS[group]?.source, loaded)
  /** A section whose source is being switched off stays visible, dimmed, until it is gone. */
  const sectionClass = (group: string, base: string) => pendingGroups[group] === false ? `${base} is_source_pending` : base
  const [busyAction, setBusyAction] = useState<string>()
  const [showReleaseNotes, setShowReleaseNotes] = useState(false)
  const busyActionRef = useRef(false)
  const [storeBlocked, setStoreBlocked] = useState(false)
  const [extensionPage, setExtensionPage] = useState(OPENCLI_EXTENSION_STORE_URL)
  const [opencliPath, setOpencliPath] = useState(settings.opencliPath)
  const [profile, setProfile] = useState(settings.profile)
  const [detailConcurrency, setDetailConcurrency] = useState(String(settings.detailConcurrency))
  const [autoSyncMinutes, setAutoSyncMinutes] = useState(String(settings.autoSyncMinutes))
  const [syncHistoryDays, setSyncHistoryDays] = useState(settings.syncHistoryDays === null ? '' : String(settings.syncHistoryDays))
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ sync: true, storage: true, aliases: false })
  const [repairProfile, setRepairProfile] = useState('')
  const [pickerLimits, setPickerLimits] = useState<Record<string, string>>(() => pickerLimitDrafts(picker))
  const [pickerMaxCandidates, setPickerMaxCandidates] = useState<Record<string, string>>(() => pickerMaxCandidateDrafts(picker))
  const [draggingPicker, setDraggingPicker] = useState<string | undefined>()
  const pickerListRef = useRef<HTMLDivElement>(null)
  const automaticQuickRefresh = useRef(quickRefreshOnOpen)
  useLayoutEffect(() => {
    let frame = 0
    let settleFrame = 0
    const resetSettingsScroll = () => {
      const settingsRoot = document.querySelector<HTMLElement>('.dsh_ref_settings')
      let node = settingsRoot?.parentElement
      while (node) { node.scrollTop = 0; node = node.parentElement }
    }
    resetSettingsScroll()
    frame = requestAnimationFrame(resetSettingsScroll)
      settleFrame = requestAnimationFrame(() => { requestAnimationFrame(resetSettingsScroll) })
      return () => { cancelAnimationFrame(frame); cancelAnimationFrame(settleFrame) }
  }, [])
  useEffect(() => { setOpencliPath(settings.opencliPath); setProfile(settings.profile); setDetailConcurrency(String(settings.detailConcurrency)); setAutoSyncMinutes(String(settings.autoSyncMinutes)); setSyncHistoryDays(settings.syncHistoryDays === null ? '' : String(settings.syncHistoryDays)) }, [settings.opencliPath, settings.profile, settings.detailConcurrency, settings.autoSyncMinutes, settings.syncHistoryDays])
  useEffect(() => { setPickerLimits(pickerLimitDrafts(picker)) }, [picker.commands.limit, picker.skills.limit, picker.files.limit, picker.sessions.limit, picker.agents.limit, picker.conversations.limit, picker.drives.limit, picker.plugins.limit])
  useEffect(() => { setPickerMaxCandidates(pickerMaxCandidateDrafts(picker)) }, [picker.commands.maxCandidates, picker.skills.maxCandidates, picker.files.maxCandidates, picker.sessions.maxCandidates, picker.agents.maxCandidates, picker.conversations.maxCandidates, picker.drives.maxCandidates, picker.plugins.maxCandidates])
  useEffect(() => {
    if (state.chatImport?.state !== 'installing') return
    const timer = setInterval(() => { void refreshChatImport?.() }, 2_000)
    return () => { clearInterval(timer) }
  }, [state.chatImport?.state, refreshChatImport])
  automaticQuickRefresh.current = quickRefreshOnOpen
  useEffect(() => {
    if (!state.loading) void automaticQuickRefresh.current?.()
  }, [state.loading])
  const connectedProfiles = state.profiles?.filter(item => item.connected) ?? []
  useEffect(() => {
    if (!connectedProfiles.some(item => item.id === repairProfile)) setRepairProfile(connectedProfiles[0]?.id ?? '')
  }, [state.profiles, repairProfile])
  // Only while the panel is open, and only the cheap call — `refresh()` also
  // shells out to OpenCLI three times for the health probes.
  // Held in a ref, and armed once: the slot rebuilds its injected actions on
  // every render, so depending on the function identity would reset the
  // interval each time and it would never actually fire.
  const pollStats = useRef(refreshStats)
  pollStats.current = refreshStats
  useEffect(() => {
    const timer = setInterval(() => { void pollStats.current() }, STATS_POLL_MS)
    return () => { clearInterval(timer) }
  }, [])
  const saveConcurrency = () => {
    const value = Number(detailConcurrency)
    if (Number.isInteger(value) && value >= 1 && value <= 8) void save({ ...settings, detailConcurrency: value })
  }
  const saveAutoSyncMinutes = () => {
    const value = Number(autoSyncMinutes)
    if (Number.isInteger(value) && value >= 15 && value <= 1440) void save({ ...settings, autoSyncMinutes: value })
  }
  const autoSyncMinutesValue = Number(autoSyncMinutes)
  const hasValidAutoSyncMinutes = Number.isInteger(autoSyncMinutesValue) && autoSyncMinutesValue >= 15 && autoSyncMinutesValue <= 1440
  const syncHistoryDaysValue = Number(syncHistoryDays)
  const hasValidSyncHistoryDays = syncHistoryDays === '' || Number.isInteger(syncHistoryDaysValue) && syncHistoryDaysValue >= 1 && syncHistoryDaysValue <= 36500
  const syncMode = settings.autoSync ? 'interval' : settings.syncOnStartup ? 'startup' : 'manual'
  const enabled = new Set(settings.enabledProviders)
  const enabledAgents = new Set(settings.enabledAgents)
  const opencliReady = Boolean(state.health?.version && state.health.opencliCompatible)
  const daemonReady = Boolean(state.health?.daemonRunning && !state.health.daemonStale)
  const extensionIncompatible = state.health?.extensionCompatible === false
  const extensionUpdate = Boolean(state.health?.extensionConnected && state.health.extensionUpdateAvailable && !extensionIncompatible)
  const extensionUnknown = Boolean(state.health?.extensionConnected && !state.health.extensionVersion)
  const extensionReady = Boolean(state.health?.extensionConnected && state.health.connectivityOk && !extensionIncompatible && !extensionUnknown)
  const extensionUnverified = Boolean(!extensionIncompatible && state.health?.extensionConnected && (!state.health.connectivityChecked || extensionUnknown))
  const adapterReady = Boolean(state.health?.pluginInstalled && state.health.adapterCompatible)
  const adapterNeedsRepair = Boolean(state.health?.pluginInstalled && !adapterReady)
  const runAction = (name: string, action: () => Promise<void>) => {
    if (busyActionRef.current || state.loading) return
    busyActionRef.current = true
    setBusyAction(name)
    void action().finally(() => { busyActionRef.current = false; setBusyAction(undefined) })
  }
  const openStore = (url = OPENCLI_EXTENSION_STORE_URL): boolean => {
    setExtensionPage(url)
    const opened = openExtensionStore(url)
    setStoreBlocked(!opened)
    return opened
  }
  const profileControl = connectedProfiles.length > 0 ? <div className="dsh_ref_check_profile">
    <DshMenuSelect ariaLabel={t('settings.profileRecoveryChoice')} value={repairProfile} options={connectedProfiles.map(item => ({ value: item.id, label: item.alias || item.id }))} onChange={setRepairProfile} />
    <Button type="button" disabled={!repairProfile || Boolean(busyAction)} onClick={() => { runAction('profile', () => useProfile(repairProfile)) }}>{busyAction === 'profile' ? t('settings.applying') : t('settings.useProfile')}</Button>
  </div> : undefined
  const needsProfileRecovery = state.health?.extensionState === 'profile-required' || state.health?.extensionState === 'profile-disconnected'
  const offerExtensionUpgrade = opencliReady && (extensionIncompatible || extensionUpdate)
  let extensionActionLabel: string | undefined
  let extensionAction: (() => void) | undefined
  if (!opencliReady) {
    extensionActionLabel = t('settings.installOpenCli'); extensionAction = () => { runAction('opencli', installOpenCli) }
  } else if (extensionIncompatible || extensionUpdate) {
    extensionActionLabel = t('settings.openExtensionStore'); extensionAction = () => { openStore() }
  } else if (extensionUnknown && daemonReady) {
    extensionActionLabel = t('settings.recheck'); extensionAction = () => { runAction('refresh', refresh) }
  } else if (!daemonReady || Boolean(state.health?.extensionConnected && state.health.connectivityChecked && !state.health.connectivityOk)) {
    extensionActionLabel = t('settings.restartDaemon'); extensionAction = () => { runAction('daemon', restartDaemon) }
  } else if (state.health?.extensionState === 'disconnected' || (needsProfileRecovery && !profileControl)) {
    extensionActionLabel = t('settings.openExtensionStore'); extensionAction = () => { runAction('extension', async () => { openStore() }) }
  }
  const extensionSecondaryLabel = offerExtensionUpgrade ? t('settings.openExtensionReleases')
    : state.health?.extensionState === 'disconnected' && daemonReady ? t('settings.restartDaemon') : undefined
  const setProviderEnabled = (provider: ChatProvider, value: boolean) => {
    const next = value ? [...new Set([...settings.enabledProviders, provider])] : settings.enabledProviders.filter(item => item !== provider)
    void save({ ...settings, enabledProviders: next })
  }
  const setAgentEnabled = (agent: LocalAgent, value: boolean) => {
    const next = value ? [...new Set([...settings.enabledAgents, agent])] : settings.enabledAgents.filter(item => item !== agent)
    void save({ ...settings, enabledAgents: next })
  }
  const savePicker = (next: PickerSettings) => { void save({ ...settings, picker: next }) }
  const withGroup = (base: PickerSettings, id: string, patch: Partial<PickerSourceSettings> & Record<string, unknown>): PickerSettings => (pickerSourceSchema.options as readonly string[]).includes(id)
    ? { ...base, [id]: { ...base[id as PickerSource], ...patch } }
    : { ...base, groups: { ...(base.groups ?? {}), [id]: { ...groupSettings(id), ...(base.groups?.[id] ?? {}), ...patch } } }
  const patchPicker = (id: string, patch: Partial<PickerSourceSettings> & Record<string, unknown>) => {
    savePicker(withGroup(picker, id, patch))
  }
  /**
   * The switch of a host-backed group is its plugin row: off unloads that
   * source for the model too. Other groups only show or hide in the menu.
   */
  const setGroupOn = async (id: string, value: boolean) => {
    const host = HOST_GROUPS[id]
    const needsRow = host !== undefined && (!value || !hostSourceLoaded(host.source, loaded))
    if (needsRow && setGroupPlugin) {
      if (pendingGroups[id] !== undefined) return
      setPendingGroups(current => ({ ...current, [id]: value }))
      let switched = false
      try { switched = await setGroupPlugin(id, value) } finally {
        setPendingGroups(current => { const { [id]: _, ...rest } = current; return rest })
      }
      if (switched) {
        if (value && !groupSettings(id).enabled) patchPicker(id, { enabled: true })
        return
      }
    }
    patchPicker(id, { enabled: value })
  }
  const draftOf = (drafts: Record<string, string>, id: string, value: number) => drafts[id] ?? String(value)
  const commitPickerLimit = (id: string) => {
    const value = Number(draftOf(pickerLimits, id, groupSettings(id).limit))
    if (Number.isInteger(value) && value >= 1 && value <= 50) {
      setPickerLimits(current => ({ ...current, [id]: String(value) }))
      if (value !== groupSettings(id).limit) patchPicker(id, { limit: value })
      return
    }
    setPickerLimits(current => ({ ...current, [id]: String(groupSettings(id).limit) }))
  }
  const commitPickerMaxCandidates = (id: string) => {
    const value = Number(draftOf(pickerMaxCandidates, id, groupSettings(id).maxCandidates))
    if (Number.isInteger(value) && value >= 1 && value <= 50) {
      setPickerMaxCandidates(current => ({ ...current, [id]: String(value) }))
      if (value !== groupSettings(id).maxCandidates) patchPicker(id, { maxCandidates: value })
      return
    }
    setPickerMaxCandidates(current => ({ ...current, [id]: String(groupSettings(id).maxCandidates) }))
  }
  const orderedGroups = () => [...groupRows].sort((a, b) => groupSettings(a.id).order - groupSettings(b.id).order)
  /** Settings sections keyed by group id, in the order the user gave those groups in the @ menu. */
  const inGroupOrder = (sections: Readonly<Record<string, ReactNode>>) => {
    const rank = new Map(orderedGroups().map((row, index) => [row.id, index]))
    return Object.keys(sections).sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity)).map(id => sections[id])
  }
  const reorderPicker = (ordered: readonly string[]) => {
    const current = orderedGroups().map(row => row.id)
    const ids = [...ordered, ...current.filter(id => !ordered.includes(id))]
    if (ids.length !== current.length || ids.every((id, index) => id === current[index])) return
    savePicker(ids.reduce((next, id, index) => withGroup(next, id, { order: index }), picker))
  }
  useEffect(() => {
    const list = pickerListRef.current
    if (!list) return
    const sortable = Sortable.create(list, {
      animation: 220,
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      handle: '.dsh_ref_picker_drag_handle',
      // The locked "write a source" row stays last.
      draggable: '.dsh_ref_picker_row:not(.dsh_ref_locked_source)',
      ghostClass: 'dsh_ref_picker_row_is_ghost',
      onStart: event => { setDraggingPicker(event.item.dataset.pickerId) },
      onEnd: event => {
        const ordered = Array.from(event.to.children)
          .map(item => item.getAttribute('data-picker-id'))
          .filter((id): id is string => groupRows.some(source => source.id === id))
        reorderPicker(ordered)
        setDraggingPicker(undefined)
      },
    })
    return () => { sortable.destroy() }
  }, [picker])
  return <section className="dsh_ref_settings">
    <div className="dsh_ref_notice_layer">{state.notice && <div className="dsh_ref_notice" role="status">{state.notice}</div>}</div>
    <header className="dsh_ref_header"><div className="dsh_ref_header_brand"><img src={REFERENCE_ANYTHING_LOGO} alt=""/><div><h2>{t('settings.title')}</h2><p>{t('settings.subtitle')}</p></div></div></header>
    <section className={`dsh_ref_update_bar${state.update?.updateAvailable ? ' is_available' : ''}`} aria-label={t('settings.updateTitle')}>
      <div className="dsh_ref_member_card" data-kubai-trigger="">
      <div className="dsh_ref_member_dither" aria-hidden="true"/>
      <div className="dsh_ref_member_head"><span>Reference Anything</span><b>v{state.update?.currentVersion ?? '—'}</b><i className={state.update?.updateAvailable ? 'is_new' : state.update?.error ? 'is_error' : undefined}/><span className="dsh_ref_update_copy"><strong>{state.update && !state.update.updateAvailable && !state.update.error ? t('settings.cardUpToDate') : updateTitle(state.update, t)}</strong></span></div>
      <dl className="dsh_ref_member_stats">
        <div><dt>{t('settings.cardSources')}</dt><dd>{groupRows.filter(row => groupOn(row.id)).length}<small>/{groupRows.length}</small></dd></div>
        <div><dt>{t('settings.cardDsh')}</dt><dd>{state.dshSessionCount?.toLocaleString() ?? '—'}</dd></div>
        <div><dt>{t('settings.cardLocal')}</dt><dd>{(state.agentStats ?? []).reduce((sum, item) => sum + (item.conversations || 0), 0).toLocaleString()}<small>{t('settings.cardFrom', { count: (state.agentStats ?? []).filter(item => item.conversations > 0).length })}</small></dd></div>
        <div><dt>{t('settings.cardWeb')}</dt><dd>{(state.stats ?? []).reduce((sum, item) => sum + (item.conversations || 0), 0).toLocaleString()}<small>{t('settings.cardFrom', { count: (state.stats ?? []).filter(item => item.conversations > 0).length })}</small></dd></div>
        <div><dt>{t('settings.cardDrives')}</dt><dd>{(state.openListMounts ?? []).filter(mount => mount.enabled).length}</dd></div>
        <div><dt>{t('settings.cardPlugins')}</dt><dd>{state.pluginCount ?? '—'}</dd></div>
      </dl>
      <div className="dsh_ref_member_front">
      <div className="dsh_ref_update_actions">
        {releaseIntro}
        {state.update?.updateAvailable && <Button className="is_primary" type="button" disabled={Boolean(busyAction)} onClick={() => {
          if (window.confirm(t('settings.updateConfirm', { version: state.update?.latestVersion ?? '' }))) runAction('package-update', installUpdate)
        }}>{busyAction === 'package-update' ? t('settings.updating') : t('settings.updateNow', { version: state.update.latestVersion })}</Button>}
        {state.update?.releaseNotes && <Button type="button" aria-expanded={showReleaseNotes} onClick={() => { setShowReleaseNotes(value => !value) }}>{t(showReleaseNotes ? 'settings.hideReleaseNotes' : 'settings.showReleaseNotes')}</Button>}
        <Button type="button" disabled={Boolean(busyAction)} onClick={() => { runAction('update-check', checkUpdate) }}>{busyAction === 'update-check' ? t('settings.checkingUpdate') : t('settings.checkUpdate')}</Button>
        <a className="dsh_ref_button is_github" href={GITHUB_REPOSITORY_URL} target="_blank" rel="noreferrer">{t('settings.github')}</a>
      </div>
      </div>
      {showReleaseNotes && state.update?.releaseNotes && <div className="dsh_ref_update_notes"><strong>{t('settings.updateContents')}</strong><div className="dsh_ref_update_markdown"><ReactMarkdown disallowedElements={['img']} components={{ a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" /> }}>{state.update.releaseNotes}</ReactMarkdown></div>{state.update.releaseUrl && <a href={state.update.releaseUrl} target="_blank" rel="noreferrer">{t('settings.fullReleaseNotes')}</a>}</div>}
      </div>
    </section>
    <div className="dsh_ref_workspace">
    {state.error && <div className="dsh_ref_error" role="alert"><strong>{t('settings.actionFailed')}</strong><span>{state.error}</span></div>}
    <section className="dsh_ref_panel dsh_ref_settings_card dsh_ref_general_settings"><div className="dsh_ref_section_head"><div><h3>{t('settings.general')}</h3><p>{t('settings.generalDetail')}</p></div></div>
      <div className="dsh_ref_picker_list" ref={pickerListRef}>{orderedGroups().map(row => <div className={`dsh_ref_picker_row${draggingPicker === row.id ? ' is_dragging' : ''}`} data-picker-id={row.id} key={row.id}>
        <div className="dsh_ref_picker_order"><button className="dsh_ref_picker_drag_handle" type="button" aria-label={t('settings.moveUp', { item: row.label })}><span aria-hidden="true">⠿</span></button></div>
        <label data-kubai-trigger="" className={`dsh_ref_picker_toggle${pendingGroups[row.id] !== undefined ? ' is_pending' : ''}`} aria-busy={pendingGroups[row.id] !== undefined}><PickerSourceLogo kind={row.id === 'commands' ? 'command' : row.id === 'skills' ? 'skill' : row.id === 'files' ? 'file' : row.id === 'sessions' ? 'session' : row.id === 'drives' ? 'drive' : row.id === 'agents' ? 'agent' : row.id === 'conversations' ? 'globe' : 'plugin'} /><span><b>{row.label}{HOST_GROUPS[row.id] ? <em className="dsh_ref_source_badge" title={t('settings.pluginBadgeTitle', { row: HOST_GROUPS[row.id]!.row })}>{t('settings.pluginBadge')}</em> : !row.builtin && <em className="dsh_ref_source_badge is_external" title={t('settings.pluginBadgeThirdParty')}>{t('settings.externalBadge')}</em>}</b>{pendingGroups[row.id] !== undefined ? <small role="status">{t(pendingGroups[row.id] ? 'settings.sourceEnabling' : 'settings.sourceDisabling')}</small> : row.detail && <small>{row.detail}</small>}</span><DshSwitch checked={groupOn(row.id)} disabled={pendingGroups[row.id] !== undefined} label={row.label} onChange={value => { void setGroupOn(row.id, value) }} /><Button className="dsh_ref_picker_expand" type="button" aria-label={row.label + ' · ' + t('settings.aliases')} aria-expanded={Boolean(openSections['aliases-' + row.id])} aria-controls={'dsh-ref-aliases-' + row.id} onClick={() => { setOpenSections(current => ({ ...current, ['aliases-' + row.id]: !current['aliases-' + row.id] })) }}><span className="dsh_ref_collapsible_chevron" aria-hidden="true"/></Button></label>
        <div className="dsh_ref_picker_aliases" id={'dsh-ref-aliases-' + row.id} hidden={!openSections['aliases-' + row.id]}><div className="dsh_ref_picker_fields">        <label className="dsh_ref_picker_limit"><span>{t('settings.collapsedItems')}</span><Input type="number" min={1} max={50} inputMode="numeric" value={draftOf(pickerLimits, row.id, groupSettings(row.id).limit)} aria-invalid={!validPickerLimit(draftOf(pickerLimits, row.id, groupSettings(row.id).limit))} onChange={event => { setPickerLimits(current => ({ ...current, [row.id]: event.target.value })) }} onBlur={() => { commitPickerLimit(row.id) }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></label>
        <label className="dsh_ref_picker_limit"><span>{t('settings.maxCandidates')}</span><Input type="number" min={1} max={50} inputMode="numeric" value={draftOf(pickerMaxCandidates, row.id, groupSettings(row.id).maxCandidates)} aria-invalid={!validPickerLimit(draftOf(pickerMaxCandidates, row.id, groupSettings(row.id).maxCandidates))} onChange={event => { setPickerMaxCandidates(current => ({ ...current, [row.id]: event.target.value })) }} onBlur={() => { commitPickerMaxCandidates(row.id) }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></label>
<label className="dsh_ref_picker_limit"><span>{t('settings.shortcut')}</span><Input type="text" maxLength={32} value={groupSettings(row.id).shortcut} placeholder={row.builtin ? DEFAULT_PICKER_SHORTCUTS[row.builtin] : row.id} onChange={event => { patchPicker(row.id, { shortcut: event.target.value.replace(/[@:\s/]/gu, '') }) }} /></label></div>{row.builtin && (SOURCE_ALIAS_GROUPS[row.builtin]?.length || (row.id === 'drives' && (state.openListMounts?.length ?? 0) > 0)) ? <div className="dsh_ref_source_aliases"><b>{t('settings.sourceAliases')}</b><small>{t('settings.sourceAliasesHint')}</small><div className="dsh_ref_source_alias_list">{(row.id === 'drives' ? (state.openListMounts ?? []).map(mount => mount.name) : SOURCE_ALIAS_GROUPS[row.builtin] ?? []).map(key => <label className="dsh_ref_source_alias_row" key={key}><span className="dsh_ref_source_alias_name"><SourceAliasIcon source={row.builtin!} keyName={key} /><b>{row.id === 'agents' ? (LOCAL_AGENT_LABEL[key as LocalAgent] ?? key) : key}</b></span><Input defaultValue={groupSettings(row.id).sourceAliases?.[key]?.join(', ') ?? ''} placeholder={key} onBlur={event => { const aliases = event.target.value.split(',').map(value => value.trim().replace(/[@:\s/]/gu, '')).filter(Boolean); patchPicker(row.id, { sourceAliases: { ...(groupSettings(row.id).sourceAliases ?? {}), [key]: aliases } }) }} /></label>)}</div></div> : null}</div>
      </div>)}
      {writeSource && <div data-kubai-trigger="" className="dsh_ref_picker_row dsh_ref_locked_source"><RimLight /><div className="dsh_ref_picker_order" aria-hidden="true"><PickerSourceLogo kind="whale" size={16} /></div><div className="dsh_ref_picker_toggle"><span><b>{t('settings.writeSourceTitle')}<em className="dsh_ref_source_badge dsh_ref_locked_badge">{t('settings.lockedBadge')}</em></b><small>{t('settings.writeSourceDetail')}</small></span><Button type="button" onClick={() => { writeSource(); close?.() }}>{t('settings.writeSourceTry')}</Button></div></div>}</div>
      <label className="dsh_ref_render_mode"><span><b>{t('settings.pickerDisplayMode')}</b><small>{t('settings.pickerDisplayModeDetail')}</small></span><DshMenuSelect value={picker.displayMode} options={[{ value: 'collapse', label: t('settings.pickerDisplayCollapse') }, { value: 'native-scroll', label: t('settings.pickerDisplayNative') }]} onChange={value => { savePicker({ ...picker, displayMode: value as PickerSettings['displayMode'] }) }} ariaLabel={t('settings.pickerDisplayMode')} /></label>
      <label className="dsh_ref_render_mode"><span><b>{t('settings.iconStyle')}</b><small>{t('settings.iconStyleDetail')}</small></span><DshMenuSelect value={picker.iconStyle} options={[{ value: 'minimal', label: t('settings.iconStyleMinimal') }, { value: 'vivid', label: t('settings.iconStyleVivid') }]} onChange={value => { savePicker({ ...picker, iconStyle: value as PickerSettings['iconStyle'] }) }} ariaLabel={t('settings.iconStyle')} /></label>
      {picker.iconStyle === 'vivid' && <div className="dsh_ref_render_mode"><span><b>{t('settings.iconColor')}</b><small>{t('settings.iconColorDetail')}</small></span><div className="dsh_ref_icon_colors" role="radiogroup" aria-label={t('settings.iconColor')}>
        <button type="button" role="radio" aria-checked={picker.iconColor === 'multi'} aria-label={t('settings.iconColorMulti')} title={t('settings.iconColorMulti')} className="dsh_ref_icon_color dsh_ref_icon_color_multi" onClick={() => { savePicker({ ...picker, iconColor: 'multi' }) }} />
        {KUBAI_COLOR_PRESETS.map(color => <button key={color} type="button" role="radio" aria-checked={picker.iconColor.toLowerCase() === color} aria-label={color} className="dsh_ref_icon_color" style={{ background: color }} onClick={() => { savePicker({ ...picker, iconColor: color }) }} />)}
        {(() => {
          const customColor = picker.iconCustomColor
          const selected = customColor !== undefined && picker.iconColor.toLowerCase() === customColor.toLowerCase() && !(KUBAI_COLOR_PRESETS as readonly string[]).includes(customColor.toLowerCase())
          const saveCustom = (hex: string) => { savePicker({ ...picker, iconCustomColor: hex.toLowerCase(), iconColor: hex.toLowerCase() }) }
          const shown = picker.iconColor === 'multi' ? (customColor ?? '#4176e6') : picker.iconColor
          return <>
            <span className="dsh_ref_icon_color dsh_ref_icon_color_custom" data-defined={customColor !== undefined || undefined} role="radio" aria-checked={selected} title={t('settings.iconColorCustom')} style={customColor !== undefined ? { background: customColor } : undefined}>
              {customColor === undefined && <span aria-hidden="true">+</span>}
              {/* Defined custom colour: first click selects it; when selected (or undefined) the native picker opens to adjust it. */}
              <input type="color" value={customColor ?? '#4176e6'} aria-label={t('settings.iconColorCustom')} onClick={event => { if (customColor !== undefined && !selected) { event.preventDefault(); savePicker({ ...picker, iconColor: customColor }) } }} onChange={event => { saveCustom(event.currentTarget.value) }} />
            </span>
            <input className="dsh_ref_icon_hex" type="text" maxLength={7} spellCheck={false} key={shown} defaultValue={shown} aria-label={t('settings.iconColorCustom')} onBlur={event => { const next = event.currentTarget.value.trim(); const hex = next.startsWith('#') ? next : '#' + next; if (hex.toLowerCase() === shown.toLowerCase()) return; if (/^#[0-9a-fA-F]{6}$/.test(hex)) saveCustom(hex); else event.currentTarget.value = shown }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
          </>
        })()}
      </div></div>}

    </section>
    {/* Source sections follow the user's @ group order. */}
    {inGroupOrder({
    plugins: sectionLoaded('plugins') && <SettingsDisclosure key="plugins" className={sectionClass('plugins', 'dsh_ref_plugin_section')} title={t('settings.pluginPicker')} description={t('settings.pluginPickerDetail')} open={Boolean(openSections.plugins)} onToggle={() => { setOpenSections(current => ({ ...current, plugins: !current.plugins })) }}>
      <section className="dsh_ref_sources dsh_ref_plugin_sources"><div className="dsh_ref_provider_controls"><label className="dsh_ref_toggle"><DshSwitch checked={picker.plugins.onlyLive} label={t('settings.pluginOnlyLive')} onChange={value => { patchPicker('plugins', { onlyLive: value }) }} /><b>{t('settings.pluginOnlyLive')}</b></label><label className="dsh_ref_toggle"><DshSwitch checked={picker.plugins.showDeepSeek} label={t('settings.pluginShowDeepSeek')} onChange={value => { patchPicker('plugins', { showDeepSeek: value }) }} /><b>{t('settings.pluginShowDeepSeek')}</b></label></div></section>
    </SettingsDisclosure>,
    agents: sectionLoaded('agents') && <SettingsDisclosure key="agents" className={sectionClass('agents', 'dsh_ref_agents_section')} title={t('settings.localAgents')} description={t('settings.localAgentsDetail')} open={Boolean(openSections.agents)} onToggle={() => { setOpenSections(current => ({ ...current, agents: !current.agents })) }}>
      <section className="dsh_ref_sources dsh_ref_agent_sources">
        <section className="dsh_ref_panel dsh_ref_settings_card dsh_ref_agent_actions">
          <div className="dsh_ref_section_head"><div><h3>{t('settings.agentActions')}</h3><p>{t('settings.agentActionsDetail')}</p></div></div>
          <div role="status">
            <p>{state.chatImport ? t(`chatImport.${state.chatImport.state}`, { version: state.chatImport.version || '—' }) : t('chatImport.checking')}</p>
            {(state.chatImportError || state.chatImport?.error) && <p role="alert">{state.chatImportError || state.chatImport?.error}</p>}
            {state.chatImport?.canUpgrade && upgradeChatImport && <Button type="button" disabled={Boolean(busyAction)} onClick={() => { runAction('chat-import-upgrade', upgradeChatImport) }}>{t(busyAction === 'chat-import-upgrade' ? 'chatImport.upgrading' : state.chatImport.version ? 'chatImport.upgrade' : 'chatImport.install')}</Button>}
            {refreshChatImport && <Button type="button" disabled={Boolean(busyAction)} onClick={() => { runAction('chat-import-check', refreshChatImport) }}>{t('chatImport.recheck')}</Button>}
          </div>
          <div className="dsh_ref_agent_action_switches">
          <label className="dsh_ref_toggle"><DshSwitch checked={picker.agents.showImport} label={t('settings.agentImport')} onChange={showImport => { savePicker({ ...picker, agents: { ...picker.agents, showImport } }) }} /><b>{t('settings.agentImport')}</b></label>
          <label className="dsh_ref_toggle"><DshSwitch checked={picker.agents.showSummary} label={t('settings.agentSummary')} onChange={showSummary => { savePicker({ ...picker, agents: { ...picker.agents, showSummary } }) }} /><b>{t('settings.agentSummary')}</b></label>
          <label className="dsh_ref_toggle"><DshSwitch checked={!picker.agents.skipConfirmation} label={t('settings.agentConfirmation')} onChange={confirmation => { savePicker({ ...picker, agents: { ...picker.agents, skipConfirmation: !confirmation } }) }} /><b>{t('settings.agentConfirmation')}</b></label>
          </div>
        </section>
        <AgentSelectionCards enabledAgents={enabledAgents} stats={state.agentStats} directories={settings.agentDirectories} onEnabled={setAgentEnabled} onPickDirectory={pickAgentDirectory} t={t} />
      </section>
    </SettingsDisclosure>,
    drives: sectionLoaded('drives') && <SettingsDisclosure key="drives" className={sectionClass('drives', 'dsh_ref_drive_section')} title={t('cloud.title')} description={t('cloud.detail')} open={Boolean(openSections.drive)} onToggle={() => { setOpenSections(current => ({ ...current, drive: !current.drive })) }}>
      <section className="dsh_ref_sources dsh_ref_drive_sources">
      <CloudDrives state={state} save={save} pickDownloadDirectory={pickCloudDriveDownloadDirectory} openDownloadDirectory={openCloudDriveDownloadDirectory} refreshOpenList={refreshOpenList} install={openListInstall} upgrade={openListUpgrade} connect={openListConnectExternal} disconnect={openListDisconnect} createMount={openListCreateMount} disableMount={openListDisableMount} removeMount={openListRemoveMount} reindexMount={openListReindex} t={t} />
      </section>
    </SettingsDisclosure>,
    conversations: sectionLoaded('conversations') && <SettingsDisclosure key="conversations" className={sectionClass('conversations', 'dsh_ref_chat_section')} title={t('settings.sources')} description={t('settings.sourcesDetail')} open={Boolean(openSections.chat)} onToggle={() => { setOpenSections(current => ({ ...current, chat: !current.chat })) }}>
      <section className="dsh_ref_sources dsh_ref_chat">
      <section className="dsh_ref_viability dsh_ref_settings_card"><div className="dsh_ref_section_head"><div><h3>{t('settings.viability')}</h3><p>{t('settings.viabilityDetail')}</p></div><div className="dsh_ref_viability_actions"><Button className="dsh_ref_recheck" type="button" disabled={state.loading || Boolean(busyAction)} onClick={() => { runAction('refresh', refresh) }}>{busyAction === 'refresh' ? t('settings.checking') : t('settings.recheck')}</Button></div></div>
        {state.loading ? <div className="dsh_ref_skeleton"><i/><i/><i/></div> : <div className="dsh_ref_checklist">
          <CheckRow label="OpenCLI" detail={openCliStateDetail(state.health, t)} ready={opencliReady}
            actionLabel={!state.health?.version ? t('settings.installOpenCli') : state.health.updateAvailable ? `更新到 v${state.health.latestVersion}` : t('settings.upgradeOpenCli')} actionBusy={busyAction === 'opencli'} actionDisabled={Boolean(busyAction)} onAction={() => { runAction('opencli', installOpenCli) }}
            secondaryLabel={t('settings.findOpenCli')} onSecondary={() => { runAction('discover', discoverOpenCli) }} />
          <CheckRow label={t('check.browserBridge')} detail={daemonStateDetail(state.health, t)} ready={daemonReady}
            actionLabel={!opencliReady ? t('settings.installOpenCli') : t('settings.restartDaemon')} actionBusy={busyAction === 'daemon'} actionDisabled={Boolean(busyAction)} onAction={() => { runAction(!opencliReady ? 'opencli' : 'daemon', !opencliReady ? installOpenCli : restartDaemon) }} />
          <CheckRow label={t('check.browserExtension')} detail={extensionStateDetail(state.health, t)} ready={extensionReady} neutral={extensionUnverified} warning={extensionUpdate}
            actionLabel={extensionActionLabel} actionBusy={busyAction === 'extension' || busyAction === 'daemon' || busyAction === 'opencli'} actionDisabled={Boolean(busyAction)} onAction={extensionAction}
            secondaryLabel={extensionSecondaryLabel} onSecondary={extensionSecondaryLabel ? () => { if (offerExtensionUpgrade) openStore(OPENCLI_RELEASES_URL); else runAction('daemon', restartDaemon) } : undefined}
            control={needsProfileRecovery ? profileControl : undefined} />
          <CheckRow label={t('check.conversationAdapter')} detail={adapterStateDetail(state.health, t)} ready={adapterReady}
            actionLabel={!opencliReady ? t('settings.installOpenCli') : adapterNeedsRepair ? t('settings.repairAdapter') : state.health?.pluginInstalled ? t('settings.reinstall') : t('settings.install')}
            actionBusy={busyAction === 'adapter'} actionDisabled={Boolean(busyAction)} onAction={() => { runAction(!opencliReady ? 'opencli' : 'adapter', !opencliReady ? installOpenCli : install) }} />
        </div>}
        {storeBlocked && <p className="dsh_ref_store_fallback" role="alert">{t('settings.extensionStoreBlocked')} <a href={extensionPage} target="_blank" rel="noreferrer">{t(extensionPage === OPENCLI_RELEASES_URL ? 'settings.openExtensionReleases' : 'settings.openExtensionStore')}</a></p>}
        {busyAction === 'setup' && state.setupStep && <p className="dsh_ref_setup_step" role="status">{t(`settings.setupStep.${state.setupStep}` as keyof typeof import('./locale.ts').zh)}</p>}
        <div className="dsh_ref_install"><div><strong>{t('settings.serviceActions')}</strong><span>{t('settings.serviceActionsDetail')}</span></div><div className="dsh_ref_service_actions"><Button className="is_primary" type="button" disabled={state.loading || Boolean(busyAction)} onClick={() => { const opened = state.health?.extensionConnected ? true : openStore(); runAction('setup', () => setupAll(opened)) }}>{busyAction === 'setup' ? t('settings.settingUp') : t('settings.oneClickSetup')}</Button></div></div>
      </section>
      <div className="dsh_ref_chat_divider dsh_ref_provider_divider" />
      <div className="dsh_ref_provider_grid">{PROVIDERS.map((provider, index) => <ProviderCard key={provider} provider={provider} index={index} progress={state.sync?.providerProgress.find(row => row.provider === provider)} stats={state.stats?.find(row => row.provider === provider)} busy={state.sync?.status === 'running'} syncDisabled={extensionIncompatible && !settings.tokenAccounts?.[provider as 'deepseek' | 'kimi' | 'qwen' | 'qianwen' | 'doubao']} tokenConnected={Boolean(settings.tokenAccounts?.[provider as 'deepseek' | 'kimi' | 'qwen' | 'qianwen' | 'doubao'])} onTokenConnect={tokenConnect && (provider === 'deepseek' || provider === 'kimi' || provider === 'qwen' || provider === 'qianwen' || provider === 'doubao') ? (disconnect => tokenConnect(provider, disconnect)) : undefined} autoSync={settings.autoSync} enabled={enabled.has(provider)} onEnabled={value => { setProviderEnabled(provider, value) }} onSync={(mode) => { void sync([provider], mode) }} onClear={() => { if (window.confirm(t('storage.clearProviderConfirm', { provider: PROVIDER_LABEL[provider] }))) void clearProvider(provider) }} t={t} />)}</div>
      {!state.loading && state.stats?.every(item => item.conversations === 0) && <div className="dsh_ref_empty">{t('settings.empty')}</div>}
      <div className="dsh_ref_source_actions"><Button className="is_primary" type="button" disabled={(extensionIncompatible && settings.enabledProviders.some(provider => !settings.tokenAccounts?.[provider as 'deepseek' | 'kimi' | 'qwen' | 'qianwen' | 'doubao'])) || state.sync?.status === 'running' || settings.enabledProviders.length === 0} onClick={() => { void sync(settings.enabledProviders, 'incremental') }}>{t('settings.syncAll')}</Button><Button type="button" disabled={(extensionIncompatible && settings.enabledProviders.some(provider => !settings.tokenAccounts?.[provider as 'deepseek' | 'kimi' | 'qwen' | 'qianwen' | 'doubao'])) || state.sync?.status === 'running' || settings.enabledProviders.length === 0} onClick={() => { if (window.confirm(t('settings.fullConfirmAll'))) void sync(settings.enabledProviders, 'full') }}>{t('settings.fullRescanAll')}</Button>{state.sync?.status === 'running' && <Button className="is_danger" type="button" onClick={() => { void cancel() }}>{t('settings.cancel')}</Button>}</div>
      {state.sync?.error && <p className="dsh_ref_inline_error dsh_ref_source_error">{state.sync.error}</p>}
      <SettingsDisclosure className="dsh_ref_sync_settings_card" title={t('settings.syncSettings')} description={t('settings.syncSettingsDetail')} open={Boolean(openSections.sync)} onToggle={() => { setOpenSections(current => ({ ...current, sync: !current.sync })) }}>
      <div className="dsh_ref_sync_settings">
      <div className="dsh_ref_form_grid">
        <label><span>{t('settings.syncMode')}</span><DshMenuSelect value={syncMode} options={[{ value: 'manual', label: t('settings.syncManual') }, { value: 'startup', label: t('settings.syncStartup') }, { value: 'interval', label: t('settings.syncInterval') }]} onChange={mode => { void save({ ...settings, autoSync: mode === 'interval', syncOnStartup: mode === 'startup' || mode === 'interval' }) }} ariaLabel={t('settings.syncMode')} /><small className="dsh_ref_field_note">{syncMode === 'manual' ? t('settings.syncManualDetail') : syncMode === 'startup' ? t('settings.syncStartupDetail') : t('settings.autoNote', { minutes: settings.autoSyncMinutes })}</small></label>
        <label><span>{t('settings.historyMode')}</span><DshMenuSelect value={settings.historyMode} options={[{ value: 'metadata-only', label: t('settings.metadataOnly') }, { value: 'offline-mirror', label: t('settings.offlineMirror') }]} onChange={value => { void save({ ...settings, historyMode: value as SettingsRecord['historyMode'] }) }} ariaLabel={t('settings.historyMode')} /><small className="dsh_ref_field_note">{settings.historyMode === 'metadata-only' ? t('settings.metadataOnlyDetail') : t('settings.offlineMirrorDetail')}</small></label>
        <label><span>{t('settings.syncHistoryDays')}</span><Input aria-label={t('settings.syncHistoryDays')} type="number" min={1} max={36500} inputMode="numeric" value={syncHistoryDays} placeholder={t('settings.historyUnlimited')} aria-invalid={!hasValidSyncHistoryDays} onChange={event => { setSyncHistoryDays(event.target.value) }} onBlur={() => { if (hasValidSyncHistoryDays) void save({ ...settings, syncHistoryDays: syncHistoryDays === '' ? null : syncHistoryDaysValue }); else setSyncHistoryDays(settings.syncHistoryDays === null ? '' : String(settings.syncHistoryDays)) }} /><small className="dsh_ref_field_note">{t('settings.syncHistoryDaysDetail')}</small></label>
        <label><span>{t('settings.opencli')}</span><Input value={opencliPath} onChange={event => { setOpencliPath(event.target.value) }} onBlur={() => { if (opencliPath.trim()) void save({ ...settings, opencliPath: opencliPath.trim() }).then(refresh) }} /><small className="dsh_ref_field_note">{t('settings.opencliDetail')}</small></label>
        <label><span>{t('settings.chromeProfile')}</span><Input list="dsh-ref-profiles" value={profile} placeholder={t('settings.defaultProfile')} onChange={event => { setProfile(event.target.value) }} onBlur={() => { void save({ ...settings, profile: profile.trim() }).then(refresh) }} /><datalist id="dsh-ref-profiles">{state.profiles?.filter(item => item.connected).map(item => <option key={item.id} value={item.alias || item.id}>{item.id}</option>)}</datalist><small className="dsh_ref_field_note">{t('settings.chromeProfileDetail')}</small></label>
        <label><span>{t('settings.detailConcurrency')}</span><Input type="number" min={1} max={8} value={detailConcurrency} aria-invalid={!(Number(detailConcurrency) >= 1 && Number(detailConcurrency) <= 8)} onChange={event => { setDetailConcurrency(event.target.value) }} onBlur={saveConcurrency} /><small className="dsh_ref_field_note">{t('settings.detailConcurrencyDetail')}</small></label>
        <label><span>{t('settings.includeThinking')}</span><DshMenuSelect value={settings.includeThinking ? 'include' : 'omit'} options={[{ value: 'omit', label: t('settings.thinkingOmit') }, { value: 'include', label: t('settings.thinkingInclude') }]} onChange={value => { void save({ ...settings, includeThinking: value === 'include' }) }} ariaLabel={t('settings.includeThinking')} /><small className="dsh_ref_field_note">{t('settings.includeThinkingDetail')}</small></label>
        <label><span>{t('settings.interval')}</span><Input type="number" min={15} max={1440} inputMode="numeric" disabled={!settings.autoSync} value={autoSyncMinutes} aria-invalid={!hasValidAutoSyncMinutes} onChange={event => { setAutoSyncMinutes(event.target.value) }} onBlur={saveAutoSyncMinutes} /><small className="dsh_ref_field_note">{t('settings.intervalDetail')}</small>{settings.autoSync && <small className="dsh_ref_field_note">{t('settings.autoNote', { minutes: settings.autoSyncMinutes })}</small>}</label>
      </div>
      </div>
      </SettingsDisclosure>
      <SettingsDisclosure className="dsh_ref_storage_section" title={t('storage.title')} description={t('storage.detail')} open={Boolean(openSections.storage)} onToggle={() => { setOpenSections(current => ({ ...current, storage: !current.storage })) }}>
        <section className="dsh_ref_storage"><div className="dsh_ref_storage_header"><div><h3>{t('storage.title')}</h3><p>{t('storage.detail')}</p></div><div className="dsh_ref_storage_metric"><span>{t('storage.usage')}</span><strong>{formatBytes(state.storage?.bytes ?? 0)}</strong></div></div></section>
        <ManageConversations state={state} syncing={state.sync?.status === 'running'} browse={browse} deleteConversation={deleteConversation} clearRemoteMissing={clearRemoteMissing} clearOldAccounts={clearOldAccounts} t={t} />
      </SettingsDisclosure>
      </section>
    </SettingsDisclosure>,
    })}
    </div>
  </section>
}

/** Progress of the job this tab started, including its terminal outcome. */
export function SyncProgress({ sync, t }: { sync: SyncStatus; t: T }) {
  const listing = sync.providerProgress.filter(row => row.phase === 'listing').length
  const pct = sync.status === 'running' ? Math.round(syncProgressFraction(sync) * 100) : 100
  return <div className="dsh_ref_progress_wrap">
    <div className={`dsh_ref_progress_track${listing > 0 ? ' is_listing' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={listing > 0 ? tProgressListing(listing, sync.completed, sync.total, t) : `${pct}% · ${sync.completed}/${sync.total}`}>
      <div className={`dsh_ref_progress_fill is_${sync.status}`} style={{ width: `${pct}%` }} />
    </div>
    <p className="dsh_ref_progress_label">{t(syncStatusKey(sync.status))} · {sync.completed}/{sync.total}{listing > 0 ? ` · ${t('sync.progressSourcesListing', { count: listing })}` : ''}</p>
    <div className="dsh_ref_progress_sources">{sync.providerProgress.map(row => <span key={row.provider}><b>{PROVIDER_LABEL[row.provider]}</b><i>{row.phase === 'listing' ? t('sync.progressSourceListing') : `${row.completed}/${row.total}`}</i></span>)}</div>
  </div>
}

/** A separate, read-only-with-respect-to-drive-files OpenList control plane. */
export function CloudDrives({ state, save, pickDownloadDirectory, openDownloadDirectory, refreshOpenList, install, upgrade, connect, disconnect, createMount, disableMount, removeMount, reindexMount, t }: {
  state: SettingsSnapshot; refreshOpenList(polling?: boolean): Promise<void>; install(): Promise<void>; upgrade(rollback?: boolean): Promise<void>
  save(value: SettingsRecord): Promise<boolean | void>; pickDownloadDirectory?(): Promise<string | null>; openDownloadDirectory?(): Promise<void>
  connect(input: { endpoint: string; username?: string; password?: string; token?: string }): Promise<void>; disconnect(): Promise<void>
  createMount(input: { id?: string; mountPath: string; driver: string; addition: Record<string, unknown> }): Promise<void>; disableMount(id: string, disabled?: boolean): Promise<void>; removeMount(id: string): Promise<void>; reindexMount(id: string): Promise<{ supported: boolean; reason?: string }>; t: T
}) {
  const initialRefresh = useRef(refreshOpenList)
  useEffect(() => { void initialRefresh.current() }, [])
  const [endpoint, setEndpoint] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [quickToken, setQuickToken] = useState('')
  const [quickDriverName, setQuickDriverName] = useState('')
  const [driverName, setDriverName] = useState('')
  const [fields, setFields] = useState<Record<string, unknown>>({})
  const [touchedFields, setTouchedFields] = useState<Record<string, true>>({})
  const [mountPath, setMountPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [optimisticState, setOptimisticState] = useState<OpenListStatus['state']>()
  const [formError, setFormError] = useState<string>()
  const [quickError, setQuickError] = useState<string>()
  const [feedback, setFeedback] = useState<string>()
  const [reauthMount, setReauthMount] = useState<OpenListMount>()
  const [showExternal, setShowExternal] = useState(false)
  const [showAddDrive, setShowAddDrive] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const selectedMounts = state.settings.enabledDriveMounts ?? (state.openListMounts ?? []).filter(mount => mount.enabled).map(mount => mount.name)
  const setMountEnabled = (name: string, enabled: boolean) => {
    const enabledDriveMounts = enabled ? [...new Set([...selectedMounts, name])] : selectedMounts.filter(item => item !== name)
    return save({ ...state.settings, enabledDriveMounts })
  }
  const configuredDownloadDirectory = state.settings.cloudDriveDownloadDirectory ?? ''
  const [downloadDirectory, setDownloadDirectory] = useState(configuredDownloadDirectory)
  const [downloadDirectoryBusy, setDownloadDirectoryBusy] = useState(false)
  const downloadSaveChain = useRef<Promise<void>>(Promise.resolve())
  const downloadSaveGeneration = useRef(0)
  const activeDownloadSaves = useRef(0)
  const downloadPickerActive = useRef(false)
  const persistedDownloadDirectory = useRef(configuredDownloadDirectory)
  const requestedDownloadDirectory = useRef(configuredDownloadDirectory)
  const status = state.openList
  const drivers = state.openListDrivers ?? []
  const quickDrivers = drivers.filter(item => item.quickAuth === true)
  const quickDriver = quickDrivers.find(item => item.name === quickDriverName) ?? quickDrivers[0]
  const quickGuide = apiPagesProviderGuide(quickDriver?.name ?? '')
  const driver = drivers.find(item => item.name === driverName) ?? drivers[0]
  const mountNames = (state.openListMounts ?? []).map(item => item.name)
  useEffect(() => {
    persistedDownloadDirectory.current = configuredDownloadDirectory
    if (activeDownloadSaves.current === 0 && !downloadPickerActive.current) {
      requestedDownloadDirectory.current = configuredDownloadDirectory
      setDownloadDirectory(configuredDownloadDirectory)
    }
  }, [configuredDownloadDirectory])
  useEffect(() => {
    if (driver && driver.name !== driverName) { setDriverName(driver.name); setFields(reauthMount ? {} : driverDefaults(driver)); setTouchedFields({}) }
  }, [driver, driverName])
  useEffect(() => {
    if (driver && mountPath === '') setMountPath(defaultOpenListMountPath(driver.name, mountNames))
  }, [driver?.name, mountNames.join('|')])
  useEffect(() => {
    if (status?.mode !== undefined) return
    setPassword(''); setQuickToken(''); setFields({}); setTouchedFields({}); setReauthMount(undefined); setFormError(undefined)
  }, [status?.mode])
  useEffect(() => {
    if (!state.openListMounts?.some(mount => mount.indexStatus === 'running')) return
    const timer = setInterval(() => { void refreshOpenList(true) }, 2_000)
    return () => clearInterval(timer)
  }, [state.openListMounts, refreshOpenList])
  const act = (action: () => Promise<void>, operation?: OpenListStatus['state']) => { if (busy) return; setBusy(true); setOptimisticState(operation); void action().catch(() => undefined).finally(() => { setBusy(false); setOptimisticState(undefined) }) }
  const submitExternal = () => {
    const input = { endpoint: endpoint.trim(), ...(username.trim() ? { username: username.trim() } : {}), ...(password ? { password } : {}) }
    act(async () => { try { await connect(input) } finally { setPassword('') } })
  }
  const submitQuick = () => {
    const addition = quickDriver && parseQuickProviderAddition(quickDriver, quickToken)
    if (!quickDriver || !addition || !status?.mode) { setQuickError(t('cloud.quickRequired')); return }
    const path = mountPath.trim() || defaultOpenListMountPath(quickDriver.name, mountNames)
    // API Pages returns a provider OAuth token, not an OpenList admin JWT.
    // It belongs only in the selected driver's addition payload.
    setQuickError(undefined)
    act(async () => { try { await createMount({ mountPath: path, driver: quickDriver.name, addition }); setMountPath(defaultOpenListMountPath(quickDriver.name, [...mountNames, path])); setFeedback(t('cloud.quickSuccess', { provider: quickDriver.name })); setQuickError(undefined) } catch { setQuickError(t('cloud.quickFailed')); throw new Error('mount failed') } finally { setQuickToken('') } })
  }
  const submitMount = () => {
    if (!driver) return
    const path = mountPath.trim() || defaultOpenListMountPath(driver.name, mountNames)
    const addition = reauthMount ? sparseReauthAddition(driver, fields, touchedFields) : normalizedDriverAddition(driver, fields)
    if (addition === undefined) { setFormError(t('cloud.required')); return }
    setFormError(undefined)
    act(async () => { try { await createMount({ ...(reauthMount === undefined ? {} : { id: reauthMount.id }), mountPath: reauthMount?.name ?? path, driver: driver.name, addition }); setReauthMount(undefined); if (reauthMount === undefined) setMountPath(defaultOpenListMountPath(driver.name, [...mountNames, path])); setFields({}); setTouchedFields({}); setFormError(undefined) } catch { setFormError(t('cloud.error')); throw new Error('mount failed') } })
  }
  const saveDownloadDirectory = (value: string): Promise<boolean> => {
    if (value === requestedDownloadDirectory.current) return Promise.resolve(true)
    requestedDownloadDirectory.current = value
    const generation = ++downloadSaveGeneration.current
    activeDownloadSaves.current += 1
    setDownloadDirectoryBusy(true)
    const nextSettings = { ...state.settings, cloudDriveDownloadDirectory: value }
    const operation = downloadSaveChain.current.then(async () => {
      let succeeded = false
      try { succeeded = await save(nextSettings) !== false } catch { succeeded = false }
      if (succeeded) persistedDownloadDirectory.current = value
      else if (generation === downloadSaveGeneration.current) {
        requestedDownloadDirectory.current = persistedDownloadDirectory.current
        setDownloadDirectory(persistedDownloadDirectory.current)
      }
      return succeeded
    }).finally(() => {
      activeDownloadSaves.current -= 1
      if (activeDownloadSaves.current === 0 && !downloadPickerActive.current) setDownloadDirectoryBusy(false)
    })
    downloadSaveChain.current = operation.then(() => undefined)
    return operation
  }
  const commitDownloadDirectory = () => { void saveDownloadDirectory(downloadDirectory) }
  const chooseDownloadDirectory = async () => {
    if (downloadPickerActive.current) return
    downloadPickerActive.current = true
    setDownloadDirectoryBusy(true)
    try {
      const value = await pickDownloadDirectory?.()
      if (value === undefined || value === null) return
      setDownloadDirectory(value)
      await saveDownloadDirectory(value)
    } catch {
      // The production adapter reports through the settings error channel.
      // Keep this event handler settled if a custom injector rejects directly.
    } finally {
      downloadPickerActive.current = false
      if (activeDownloadSaves.current === 0) setDownloadDirectoryBusy(false)
    }
  }
  return <section className="dsh_ref_cloud" aria-label={t('cloud.title')}>
    {status && <span className="dsh_ref_health dsh_ref_cloud_status">{t(`cloud.state.${optimisticState ?? status.state}` as keyof typeof import('./locale.ts').zh)}</span>}
    <ol className="dsh_ref_cloud_steps"><li className={status?.mode ? 'is_done' : 'is_current'}><b>1</b><span><strong>{t('cloud.stepEnable')}</strong><small>{status?.mode ? t('cloud.stepDone') : t('cloud.stepEnableDetail')}</small></span></li><li className={(state.openListMounts?.length ?? 0) > 0 ? 'is_done' : status?.mode ? 'is_current' : ''}><b>2</b><span><strong>{t('cloud.stepAdd')}</strong><small>{(state.openListMounts?.length ?? 0) > 0 ? t('cloud.stepDone') : t('cloud.stepAddDetail')}</small></span></li><li className={(state.openListMounts?.some(mount => mount.status === 'ready')) ? 'is_done' : ''}><b>3</b><span><strong>{t('cloud.stepUse')}</strong><small>{t('cloud.stepUseDetail')}</small></span></li></ol>
    <p className="dsh_ref_auto_note">{t('cloud.license')} <a href="https://github.com/OpenListTeam/OpenList/tree/v4.2.2" target="_blank" rel="noreferrer">{t('cloud.source')}</a></p>
    <div className="dsh_ref_cloud_download">
      <div className="dsh_ref_cloud_download_copy"><strong>{t('cloud.downloadDirectory')}</strong><small>{t('cloud.downloadDirectoryDetail')}</small></div>
      <label><span>{configuredDownloadDirectory || state.storage?.systemTempDirectory || t('cloud.downloadDirectory')}</span><Input aria-label={t('cloud.downloadDirectory')} value={downloadDirectory} placeholder={state.storage?.systemTempDirectory ?? t('cloud.downloadDirectoryPlaceholder')} disabled={downloadDirectoryBusy} onChange={event => { setDownloadDirectory(event.target.value) }} onBlur={commitDownloadDirectory} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commitDownloadDirectory() } }} /></label>
      <div className="dsh_ref_cloud_download_actions"><Button type="button" disabled={downloadDirectoryBusy} onClick={() => { void chooseDownloadDirectory() }}>{t('cloud.chooseDirectory')}</Button><Button type="button" disabled={downloadDirectoryBusy} onClick={() => { void openDownloadDirectory?.() }}>{t('cloud.openDirectory')}</Button><Button type="button" disabled={downloadDirectoryBusy || !configuredDownloadDirectory} onClick={() => { setDownloadDirectory(''); void saveDownloadDirectory('') }}>{t('cloud.resetDownloadDirectory')}</Button></div>
    </div>
    {status?.error && <p className="dsh_ref_inline_error">{status.error}</p>}
    <div className="dsh_ref_cloud_actions">
      {status?.mode !== 'external' && (!status?.installed || !status.mode) && <Button className="is_primary" type="button" disabled={busy} onClick={() => act(install, 'downloading')}>{t('cloud.enable')}</Button>}
      {status?.mode && <Button className="is_primary" type="button" disabled={busy} onClick={() => { setShowAddDrive(value => { if (value) { setQuickToken(''); setQuickError(undefined) }; return !value }); setShowAdvanced(false) }}>{showAddDrive ? t('cloud.cancelAdd') : t('cloud.addDrive')}</Button>}
      {status?.upgradeAvailable && <Button type="button" disabled={busy} onClick={() => act(() => upgrade(false), 'upgrade')}>{t('cloud.upgrade')}</Button>}
      {status?.mode !== 'external' && status?.installed && !status.upgradeAvailable && status.newerVersion !== true && <Button type="button" disabled={busy} onClick={() => act(() => upgrade(false), 'downloading')}>{t('cloud.repair')}</Button>}
      {status?.mode !== 'external' && status?.supportsRollback && <Button type="button" disabled={busy} onClick={() => act(() => upgrade(true), 'downloading')}>{t('cloud.rollback')}</Button>}
      {status?.mode && <Button type="button" disabled={busy} onClick={() => act(disconnect)}>{t('cloud.disconnect')}</Button>}
      {!status?.mode && <Button type="button" disabled={busy} onClick={() => setShowExternal(value => !value)}>{showExternal ? t('cloud.hideAdvanced') : t('cloud.connectExisting')}</Button>}
    </div>
    {!status?.mode && showExternal && <div className="dsh_ref_cloud_connect">
      <label><span>{t('cloud.endpoint')}</span><Input value={endpoint} placeholder="https://openlist.example" onChange={event => setEndpoint(event.target.value)} /></label>
      <label><span>{t('cloud.username')}</span><Input value={username} onChange={event => setUsername(event.target.value)} /></label>
      <label><span>{t('cloud.password')}</span><Input type="password" value={password} onChange={event => setPassword(event.target.value)} /></label>
      <Button type="button" disabled={busy || !endpoint.trim()} onClick={submitExternal}>{t('cloud.connect')}</Button>
    </div>}
    {status?.mode && showAddDrive && quickDrivers.length > 0 && <div className="dsh_ref_cloud_quick">
      <div className="dsh_ref_cloud_quick_head"><h4>{t('cloud.quickLoginTitle')}</h4><p>{t('cloud.quickLoginDetail')}</p></div>
      <ol className="dsh_ref_quick_tasks">
        <li className="is_done"><b>1</b><div><strong>{t('cloud.quickStepChoose')}</strong><label><span>{t('cloud.quickChooseLabel')}</span><DshMenuSelect ariaLabel={t('cloud.quickChooseLabel')} value={quickDriver?.name ?? ''} disabled={busy} options={quickDrivers.map(item => ({ value: item.name, label: item.name }))} onChange={value => { setQuickDriverName(value); setMountPath(defaultOpenListMountPath(value, mountNames)); setQuickToken(''); setQuickError(undefined) }} /></label></div></li>
        <li><b>2</b><div><strong>{t('cloud.quickStepAuthorize', { provider: quickDriver?.name ?? '' })}</strong><p>{t('cloud.quickAuthorizeDetail', { provider: quickDriver?.name ?? '' })}</p><div className="dsh_ref_api_pages_guide"><strong>{t('cloud.quickOnPage')}</strong><ol><li>{t('cloud.quickPageChoose', { option: quickGuide.option })}</li>{quickGuide.parameters === 'official' && <li>{t('cloud.quickPageOfficial')}</li>}{quickGuide.parameters === 'automatic' && <li>{t('cloud.quickPageAutomatic')}</li>}{quickGuide.parameters === 'own' && <li>{t('cloud.quickPageOwn')}</li>}<li>{t('cloud.quickPageGet')}</li><li>{t('cloud.quickPageCopy', { result: quickGuide.result })}</li></ol></div><a className="dsh_ref_button is_primary" href="https://api.oplist.org/" target="_blank" rel="noreferrer">{t('cloud.quickProviderNamed', { provider: quickDriver?.name ?? '' })}</a></div></li>
        <li className={quickToken ? 'is_done' : 'is_current'}><b>3</b><div><strong>{t('cloud.quickStepPaste')}</strong><label><span>{t('cloud.quickPasteLabel')}</span><textarea className="dsh_ref_masked_secret" rows={3} value={quickToken} placeholder={t('cloud.quickPastePlaceholder')} aria-invalid={quickError ? true : undefined} aria-describedby="dsh-ref-quick-secret-note" onChange={event => { setQuickToken(event.target.value); setQuickError(undefined) }} autoComplete="off" spellCheck={false} /></label><small id="dsh-ref-quick-secret-note">{t('cloud.quickSecretNote')}</small>{quickError && <p className="dsh_ref_inline_error" role="alert">{quickError}</p>}</div></li>
      </ol>
      <div className="dsh_ref_quick_summary"><span>{t('cloud.quickWillAdd')}</span><strong>{quickDriver?.name} · {mountPath || (quickDriver ? defaultOpenListMountPath(quickDriver.name, mountNames) : '')}</strong></div>
      <Button className="is_primary dsh_ref_quick_submit" type="button" aria-busy={busy} disabled={busy || !quickDriver || quickProviderAuthFields(quickDriver).length === 0} onClick={submitQuick}>{busy ? t('cloud.quickConnecting') : t('cloud.quickAdd')}</Button>
    </div>}
    {status?.mode && showAddDrive && !reauthMount && <Button className="dsh_ref_advanced_toggle" type="button" onClick={() => setShowAdvanced(value => !value)}>{showAdvanced ? t('cloud.hideAdvanced') : t('cloud.showAdvanced')}</Button>}
    {status?.mode && (reauthMount !== undefined || (showAddDrive && (showAdvanced || quickDrivers.length === 0))) && <div className="dsh_ref_cloud_mount_form">
      <h4>{reauthMount ? t('cloud.reauthTitle', { name: reauthMount.name }) : t('cloud.advancedConnection')}</h4>
      <label><span>{t('cloud.driver')}</span><DshMenuSelect ariaLabel={t('cloud.driver')} value={driver?.name ?? ''} disabled={reauthMount !== undefined} options={drivers.map(item => ({ value: item.name, label: item.name }))} onChange={value => { const next = drivers.find(item => item.name === value); setDriverName(value); setFields(next ? driverDefaults(next) : {}); setTouchedFields({}); setMountPath(defaultOpenListMountPath(value, mountNames)) }} /></label>
      {driver?.description && <small>{driver.description}</small>}
      {driver?.fields.map(field => <div className="dsh_ref_cloud_field" key={field.name}><span>{field.label}{field.required && !reauthMount ? ' *' : ''}</span>{field.type === 'boolean' ? <Checkbox label={field.label} checked={fields[field.name] === true} onChange={checked => { setFields(value => ({ ...value, [field.name]: checked })); setTouchedFields(value => ({ ...value, [field.name]: true })) }} /> : field.type === 'select' ? <DshMenuSelect ariaLabel={field.label} value={String(fields[field.name] ?? '')} options={[...(reauthMount ? [{ value: '', label: '—' }] : []), ...(field.options ?? [])]} onChange={next => { setFields(value => ({ ...value, [field.name]: next })); setTouchedFields(value => ({ ...value, [field.name]: true })) }} /> : <Input type={field.secret ? 'password' : field.type === 'number' ? 'number' : 'text'} value={String(fields[field.name] ?? '')} onChange={event => { setFields(value => ({ ...value, [field.name]: event.target.value })); setTouchedFields(value => ({ ...value, [field.name]: true })) }} />}</div>)}
      {!reauthMount && <label><span>{t('cloud.mountPath')}</span><Input value={mountPath} onChange={event => setMountPath(event.target.value)} /></label>}<Button type="button" disabled={busy || !driver} onClick={submitMount}>{reauthMount ? t('cloud.reauth') : t('cloud.create')}</Button>{formError && <p className="dsh_ref_inline_error">{formError}</p>}
    </div>}
    <div className="dsh_ref_cloud_cards">{(state.openListMounts ?? []).map(mount => <article key={mount.id}>
      <strong>{mount.name}</strong>
      <span>{mount.driver} · {mount.status === 'ready' ? t('cloud.ready') : mount.status === 'disabled' || !mount.enabled ? t('cloud.disabled') : t('cloud.error')}{mount.indexStatus ? ` · ${mount.indexStatus}` : ''}</span>
      {mount.error && <small className="dsh_ref_inline_error">{mount.error}</small>}
      {mount.capacityTotal !== undefined && <small>{formatBytes(mount.capacityUsed ?? 0)} / {formatBytes(mount.capacityTotal)}</small>}
      {mount.indexProgress !== undefined && <div className="dsh_ref_progress_track"><div className="dsh_ref_progress_fill" style={{ width: `${Math.round(mount.indexProgress * 100)}%` }} /></div>}
      <div>
        <label className="dsh_ref_cloud_mount_enabled"><DshSwitch checked={mount.enabled && selectedMounts.includes(mount.name)} disabled={busy} label={t('provider.enabled')} onChange={value => { act(async () => { await disableMount(mount.id, !value); await setMountEnabled(mount.name, value) }) }} /><b>{t('provider.enabled')}</b></label>
        <Button type="button" disabled={busy} onClick={() => { setShowAddDrive(true); setReauthMount(mount); setDriverName(mount.driver); setFields({}); setTouchedFields({}) }}>{t('cloud.reauth')}</Button>
        <Button type="button" disabled={busy} onClick={() => act(async () => { const result = await reindexMount(mount.id); setFeedback(result.supported ? t('cloud.reindexStarted') : (result.reason ?? t('cloud.reindexUnsupported'))) })}>{t('cloud.reindex')}</Button>
        <Button className="is_danger" type="button" disabled={busy} onClick={() => { if (window.confirm(t('cloud.removeConfirm'))) act(() => removeMount(mount.id)) }}>{t('cloud.remove')}</Button>
      </div>
    </article>)}</div>
    {feedback && <p className="dsh_ref_auto_note" role="status">{feedback}</p>}
    {status?.mode && <p className="dsh_ref_auto_note">{t('cloud.removeDetail')}</p>}
  </section>
}

export function defaultOpenListMountPath(driver: string, existing: readonly string[]): string {
  const base = `/${driver.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'drive'}`
  const set = new Set(existing)
  if (!set.has(base)) return base
  for (let suffix = 2; ; suffix += 1) if (!set.has(`${base}-${suffix}`)) return `${base}-${suffix}`
}

export interface ApiPagesProviderGuide { readonly option: string; readonly parameters: 'official' | 'automatic' | 'own'; readonly result: string }

/** Exact labels currently shown by the official API Pages token tool. */
export function apiPagesProviderGuide(driver: string): ApiPagesProviderGuide {
  const name = driver.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (name === 'onedrive' || name === 'onedriveapp') return { option: 'OneDrive (OAuth2) 个人账号', parameters: 'official', result: '刷新令牌（Refresh Token）' }
  if (['aliyundrive', 'aliyundriveopen', 'aliyunpan'].includes(name)) return { option: '阿里云盘 (Client) 直接登录', parameters: 'automatic', result: '刷新令牌（Refresh Token）' }
  if (['baidu', 'baidunetdisk', 'baiduphoto'].includes(name)) return { option: '百度网盘 (OAuth2) 验证登录', parameters: 'official', result: '刷新令牌（Refresh Token）' }
  if (name === 'quark' || name === 'quarktv') return { option: '夸克网盘 (OAuth2) 验证登录', parameters: 'official', result: '刷新令牌（Refresh Token）' }
  if (name === '115' || name === '115cloud') return { option: '115 网盘 (QRCode) 扫码登录', parameters: 'automatic', result: '页面生成的完整令牌' }
  if (['123pan', '123panopen', '123panlink'].includes(name)) return { option: '123 网盘 (OAuth2) 跳转登录', parameters: 'automatic', result: '访问令牌（Access Token）' }
  if (name === 'dropbox') return { option: 'Drop Box (OAuth2) 跳转登录', parameters: 'own', result: '刷新令牌（Refresh Token）' }
  if (name === 'googledrive' || name === 'googlephoto' || name === 'googlephotos') return { option: 'GoogleDrive Login (OAuth2)', parameters: 'official', result: '刷新令牌（Refresh Token）' }
  if (name === 'yandex' || name === 'yandexdisk') return { option: 'YandexDrive Login (OAuth2)', parameters: 'official', result: '刷新令牌（Refresh Token）' }
  return { option: driver, parameters: 'official', result: '页面底部生成的完整令牌' }
}

export function driverDefaults(driver: OpenListDriver): Record<string, unknown> {
  return Object.fromEntries(driver.fields.map(field => [field.name, field.secret && field.hasDefault ? undefined : field.default ?? (field.type === 'boolean' ? false : field.type === 'select' ? field.options?.[0]?.value ?? '' : '')]))
}

/** Returns undefined when a schema-required value is absent or malformed. */
export function normalizedDriverAddition(driver: OpenListDriver, values: Record<string, unknown>): Record<string, unknown> | undefined {
  const output: Record<string, unknown> = {}
  for (const field of driver.fields) {
    const value = values[field.name]
    if (field.type === 'number') {
      const number = typeof value === 'number' ? value : Number(value)
      if (String(value ?? '').trim() === '' && field.hasDefault === true) continue
      if (!Number.isFinite(number) || (field.required && String(value ?? '').trim() === '')) return undefined
      if (String(value ?? '').trim() !== '') output[field.name] = number
    } else if (field.type === 'boolean') {
      if (value === undefined && field.hasDefault === true) continue
      if (value === undefined && field.required) return undefined
      output[field.name] = value === true
    } else {
      const text = typeof value === 'string' ? value : ''
      if (field.required && field.hasDefault !== true && text.trim() === '') return undefined
      if (text !== '') output[field.name] = text
    }
  }
  return output
}

/** Reauth is a sparse credential patch: untouched schema defaults stay remote. */
export function sparseReauthAddition(driver: OpenListDriver, values: Record<string, unknown>, touched: Readonly<Record<string, true>>): Record<string, unknown> | undefined {
  const output: Record<string, unknown> = {}
  for (const field of driver.fields) {
    if (touched[field.name] !== true) continue
    const value = values[field.name]
    if (field.type === 'boolean') { output[field.name] = value === true; continue }
    if (field.type === 'number') {
      const text = String(value ?? '').trim()
      if (text === '') continue
      const number = Number(text)
      if (!Number.isFinite(number)) return undefined
      output[field.name] = number
      continue
    }
    const text = typeof value === 'string' ? value.trim() : ''
    // Clearing an existing remote secret needs a dedicated explicit action;
    // an empty text field is merely left unchanged.
    if (text !== '') output[field.name] = text
  }
  return output
}

/** Curated API Pages flow only chooses a field; schema remains server-driven. */
export function quickProviderAuthFields(driver: OpenListDriver): OpenListDriver['fields'][number][] {
  return driver.fields.filter(field => (field.secret ?? /(token|password|secret|cookie|authorization|credential)/i.test(field.name)) && /(token|oauth|refresh|access|authorization|cookie|credential)/i.test(field.name))
}

/** Parse API Pages output without guessing which credential a multi-field driver needs. */
export function parseQuickProviderAddition(driver: OpenListDriver, input: string): Record<string, unknown> | undefined {
  const text = input.trim()
  if (text === '') return undefined
  const authFields = quickProviderAuthFields(driver)
  if (authFields.length === 0) return undefined
  let supplied: Record<string, unknown>
  if (text.startsWith('{')) {
    try { const value: unknown = JSON.parse(text); if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined; supplied = value as Record<string, unknown> } catch { return undefined }
  } else if (text.includes('=')) {
    supplied = {}
    for (const line of text.split(/\r?\n/)) {
      if (line.trim() === '') continue
      const separator = line.indexOf('=')
      if (separator < 1) return undefined
      const key = line.slice(0, separator).trim(); const value = line.slice(separator + 1).trim()
      if (key === '' || Object.hasOwn(supplied, key)) return undefined
      supplied[key] = value
    }
  } else {
    if (authFields.length !== 1) return undefined
    supplied = { [authFields[0]!.name]: text }
  }
  const allowed = new Set(driver.fields.map(field => field.name))
  if (Object.keys(supplied).some(key => !allowed.has(key))) return undefined
  return normalizedDriverAddition(driver, { ...driverDefaults(driver), ...supplied })
}

function tProgressListing(listing: number, completed: number, total: number, t: T): string {
  return t('sync.progressListing', { listing, completed, total })
}

function syncStatusKey(status: SyncStatus['status']): 'sync.running' | 'sync.complete' | 'sync.partial' | 'sync.cancelled' | 'sync.failed' {
  return `sync.${status}` as 'sync.running' | 'sync.complete' | 'sync.partial' | 'sync.cancelled' | 'sync.failed'
}

interface ManageProps {
  state: SettingsSnapshot
  syncing: boolean
  browse(query: string, provider: ChatProvider | undefined, offset: number): Promise<void>
  deleteConversation(uriId: string): Promise<void>
  clearRemoteMissing?: () => Promise<void>
  clearOldAccounts?: () => Promise<void>
  t: T
}
/**
 * The local mirror as a list you can prune.
 *
 * Unlike the provider cards, which count what is indexed, this surfaces
 * individual rows — including ones the provider no longer lists, which are
 * exactly the ones worth deleting.
 */
export function ManageConversations({ state, syncing, browse, deleteConversation, clearRemoteMissing, clearOldAccounts, t }: ManageProps) {
  const browseState = state.browse
  const [text, setText] = useState(browseState?.query ?? '')
  const debounce = useRef<ReturnType<typeof setTimeout>>()

  // First page once, when the panel mounts.
  useEffect(() => {
    if (browseState === undefined) void browse('', undefined, 0)
  }, [])

  // Typed text is debounced; provider and pagination changes fetch at once.
  useEffect(() => {
    if (text === (browseState?.query ?? '')) return
    clearTimeout(debounce.current)
    debounce.current = setTimeout(() => { void browse(text, browseState?.provider, 0) }, SEARCH_DEBOUNCE_MS)
    return () => { clearTimeout(debounce.current) }
  }, [text])

  const page = browseState?.page
  const items = page?.items ?? []
  const total = page?.total ?? 0
  const offset = browseState?.offset ?? 0

  return <div className="dsh_ref_manage">
    <div className="dsh_ref_section_head"><div><h3>{t('manage.title')}</h3><p>{t('manage.detail')}</p></div><div className="dsh_ref_manage_actions"><Button className="is_danger" type="button" disabled={syncing || !(state.storage?.oldAccountConversations) || !clearOldAccounts} title={syncing ? t('manage.deleteDisabled') : undefined} onClick={() => { if (window.confirm(t('manage.deleteOldAccountsConfirm'))) void clearOldAccounts?.() }}>{t('manage.deleteOldAccounts')}</Button><Button className="is_danger" type="button" disabled={syncing || !(state.storage?.remoteMissing) || !clearRemoteMissing} title={syncing ? t('manage.deleteDisabled') : undefined} onClick={() => { if (window.confirm(t('manage.deleteMissingConfirm'))) void clearRemoteMissing?.() }}>{t('manage.deleteMissing')}</Button></div></div>
    <div className="dsh_ref_manage_filters">
      <Input placeholder={t('manage.searchPlaceholder')} value={text} onChange={event => { setText(event.target.value) }} />
      <DshMenuSelect value={browseState?.provider ?? ''} ariaLabel={t('manage.allProviders')} options={[{ value: '', label: t('manage.allProviders') }, ...PROVIDERS.map(provider => ({ value: provider, label: PROVIDER_LABEL[provider] }))]} onChange={value => { void browse(text, (value || undefined) as ChatProvider | undefined, 0) }} />
    </div>
    {items.length === 0
      ? <p className="dsh_ref_manage_empty">{page === undefined ? t('manage.loading') : t('manage.empty')}</p>
      : <ul className="dsh_ref_manage_list">
        {items.map(item => <li className="dsh_ref_manage_row" key={item.uriId}>
          <div className="dsh_ref_manage_main">
            <div className="dsh_ref_manage_title_row">
              <span className="dsh_ref_manage_title">{item.title}</span>
              <span className="dsh_ref_badge">{PROVIDER_LABEL[item.provider]}</span>
              {item.remoteMissing && <span className="dsh_ref_badge is_warn">{t('manage.noLongerListed')}</span>}
            </div>
            <span className="dsh_ref_manage_meta">{t('manage.updated', { date: formatUpdatedDate(item.updatedAt, t) })}</span>
          </div>
          <div className="dsh_ref_manage_row_actions">
            <a className={item.url ? undefined : 'is_disabled'} href={item.url || undefined} target="_blank" rel="noopener noreferrer"
              aria-disabled={!item.url} onClick={event => { if (!item.url) event.preventDefault() }}>{t('manage.open')}</a>
            <Button type="button" className="is_danger" disabled={syncing}
              title={syncing ? t('manage.deleteDisabled') : undefined}
              onClick={() => {
                if (window.confirm(t('manage.deleteConfirm', { title: item.title }))) void deleteConversation(item.uriId)
              }}>{t('manage.delete')}</Button>
          </div>
        </li>)}
      </ul>}
    <div className="dsh_ref_pagination">
      <Button type="button" disabled={offset === 0} onClick={() => { void browse(text, browseState?.provider, Math.max(0, offset - PAGE_SIZE)) }}>{t('manage.previous')}</Button>
      <span>{total === 0 ? t('manage.paginationEmpty') : t('manage.pagination', { start: offset + 1, end: offset + items.length, total })}</span>
      <Button type="button" disabled={offset + items.length >= total} onClick={() => { void browse(text, browseState?.provider, offset + PAGE_SIZE) }}>{t('manage.next')}</Button>
    </div>
  </div>
}

function formatUpdatedDate(value: string, t: T): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? t('conversation.unknownDate') : date.toLocaleDateString()
}

function CheckRow({ label, detail, ready, neutral = false, warning = false, actionLabel, secondaryLabel, actionBusy, actionDisabled, onAction, onSecondary, control }: {
  label: string; detail: string; ready: boolean; neutral?: boolean; warning?: boolean; actionLabel?: string; secondaryLabel?: string
  actionBusy?: boolean; actionDisabled?: boolean; onAction?: () => void; onSecondary?: () => void; control?: ReactNode
}) {
  const stateClass = warning ? 'is_update' : ready ? 'is_ready' : neutral ? 'is_neutral' : 'is_error'
  return <div className="dsh_ref_check"><span className={stateClass}>{warning ? '!' : ready ? '✓' : neutral ? '•' : '×'}</span><div className="dsh_ref_check_body"><strong>{label}</strong><small className={warning ? 'is_update' : !ready && !neutral ? 'is_warning' : undefined}>{detail}</small>{(!ready || warning) && (control || onAction || onSecondary) && <div className="dsh_ref_check_actions">{control}{onAction && actionLabel && <Button type="button" aria-busy={actionBusy} disabled={actionDisabled} onClick={onAction}>{actionBusy ? `${actionLabel}…` : actionLabel}</Button>}{onSecondary && secondaryLabel && <Button type="button" disabled={actionDisabled} onClick={onSecondary}>{secondaryLabel}</Button>}</div>}</div></div>
}

function updateTitle(update: PackageUpdateStatus | undefined, t: T): string {
  if (!update) return t('settings.updateTitle')
  if (update.updateAvailable) return t('settings.updateAvailable', { version: update.latestVersion })
  if (update.error) return t('settings.updateCheckFailed')
  return t('settings.upToDate', { version: update.currentVersion })
}

function updateDetail(update: PackageUpdateStatus | undefined, t: T): string {
  if (!update) return t('settings.updateCheckingAutomatically')
  if (update.error) return update.error
  if (update.updateAvailable) return t('settings.updateAvailableDetail', { current: update.currentVersion, latest: update.latestVersion })
  return t('settings.upToDateDetail')
}

function pickerLimitDrafts(picker: PickerSettings): Record<PickerSource, string> {
  return { commands: String(picker.commands.limit), skills: String(picker.skills.limit), files: String(picker.files.limit), sessions: String(picker.sessions.limit), agents: String(picker.agents.limit), conversations: String(picker.conversations.limit), drives: String(picker.drives.limit), plugins: String(picker.plugins.limit) }
}

function pickerMaxCandidateDrafts(picker: PickerSettings): Record<PickerSource, string> {
  return { commands: String(picker.commands.maxCandidates), skills: String(picker.skills.maxCandidates), files: String(picker.files.maxCandidates), sessions: String(picker.sessions.maxCandidates), agents: String(picker.agents.maxCandidates), conversations: String(picker.conversations.maxCandidates), drives: String(picker.drives.maxCandidates), plugins: String(picker.plugins.maxCandidates) }
}

export function validPickerLimit(value: string): boolean {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 50
}

export function ProviderCard({ provider, progress, stats, busy, syncDisabled = false, autoSync, enabled, onEnabled, onSync, onClear, tokenConnected, onTokenConnect, index, t }: { tokenConnected?: boolean; onTokenConnect?(disconnect: boolean): Promise<void>; provider: ChatProvider; progress?: SyncStatus['providerProgress'][number]; stats?: ProviderStats; busy: boolean; syncDisabled?: boolean; autoSync: boolean; enabled: boolean; onEnabled(value: boolean): void; onSync(mode: 'incremental' | 'full'): void; onClear(): void; index: number; t: T }) {
  const [connecting, setConnecting] = useState(false)
  const label = PROVIDER_LABEL[provider]
  const date = stats?.lastSyncedAt ? new Date(stats.lastSyncedAt).toLocaleString() : t('provider.neverSynced')
  const phase = progress && !busy && (progress.phase === 'listing' || progress.phase === 'syncing') ? 'cancelled' : progress?.phase
  const percent = phase === 'complete' ? 100 : progress && progress.total > 0 ? Math.min(100, Math.max(0, progress.completed / progress.total * 100)) : 0
  const progressText = !progress ? '' : phase === 'listing' ? t('sync.progressSourceListing') : `${t(syncStatusKey(phase === 'syncing' ? 'running' : phase as SyncStatus['status']))} · ${progress.completed}/${progress.total}`
  return <article className={`dsh_ref_provider dsh_ref_provider_${provider}`} style={{ '--dsh-ref-index': index } as CSSProperties}>
    {progress && <>
      <div className={`dsh_ref_card_progress${phase === 'listing' ? ' is_listing' : ''}`} style={{ width: phase === 'listing' ? '30%' : `${percent}%` }} aria-hidden="true" />
      <span className="dsh_ref_card_progress_status" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={phase === 'listing' ? undefined : Math.round(percent)} aria-valuetext={progressText}>{progressText}</span>
    </>}
    <div className="dsh_ref_provider_main"><span className="dsh_ref_provider_mark"><ProviderLogo provider={provider} /></span><div className="dsh_ref_provider_content"><div className="dsh_ref_provider_summary"><h4>{label}</h4><strong>{stats?.conversations ?? 0}<span>{t('provider.localConversations')}</span></strong><small>{t('provider.lastUpdated', { date })}</small></div>{progress?.error && <em className="dsh_ref_provider_error">{progress.error}</em>}</div></div>
    {['qwen', 'qianwen', 'doubao'].includes(provider) && <small className="dsh_ref_hint">{t(provider === 'doubao' ? 'provider.recentScope' : 'provider.ordinaryScope')}</small>}
    {onTokenConnect && <div className="dsh_ref_provider_controls dsh_ref_token_controls"><small>{t(tokenConnected ? 'provider.tokenSaved' : 'provider.tokenHint')}</small><Button type="button" disabled={busy || connecting} onClick={() => { setConnecting(true); void onTokenConnect(false).finally(() => { setConnecting(false) }) }}>{t(connecting ? 'provider.tokenWorking' : tokenConnected ? 'provider.tokenReconnect' : 'provider.tokenConnect')}</Button>{tokenConnected && <Button type="button" disabled={busy || connecting} onClick={() => { setConnecting(true); void onTokenConnect(true).finally(() => { setConnecting(false) }) }}>{t('provider.tokenDisconnect')}</Button>}</div>}
    <div className="dsh_ref_provider_foot"><div className="dsh_ref_provider_controls"><label className="dsh_ref_toggle"><DshSwitch checked={enabled} label={t('provider.enabled')} onChange={onEnabled} /><b>{t('provider.enabled')}</b></label><div className="dsh_ref_provider_actions"><Button type="button" disabled={busy || syncDisabled} onClick={() => { onSync('incremental') }}>{t('provider.syncNow')}</Button><Button type="button" disabled={busy || syncDisabled} onClick={() => { if (window.confirm(t('provider.fullConfirm', { provider: label }))) onSync('full') }}>{t('provider.fullResync')}</Button><Button className="is_danger" type="button" disabled={busy || !stats?.conversations} onClick={onClear}>{t('storage.clearProvider')}</Button></div></div></div>
  </article>
}

export function AgentSelectionCards({ enabledAgents, stats, directories, onEnabled, onPickDirectory, t }: { enabledAgents: ReadonlySet<LocalAgent>; stats?: readonly AgentStats[]; directories?: Partial<Record<LocalAgent, string>>; onEnabled(agent: LocalAgent, value: boolean): void; onPickDirectory?(agent: LocalAgent): Promise<void>; t: T }) {
  return <div className="dsh_ref_reference_choices dsh_ref_agent_choices">
    <div className="dsh_ref_provider_grid dsh_ref_agent_grid dsh_ref_selection_grid">{ALL_LOCAL_AGENTS.map((agent, index) => <AgentCard key={agent} agent={agent} index={index} enabled={enabledAgents.has(agent)} conversations={stats?.find(row => row.agent === agent)?.conversations} status={stats?.find(row => row.agent === agent)} directory={directories?.[agent]} onEnabled={value => { onEnabled(agent, value) }} onPickDirectory={onPickDirectory} t={t} />)}</div>
  </div>
}

export function DriveSelectionCards({ state, save, t }: { state: SettingsSnapshot; save(value: SettingsRecord): Promise<boolean | void>; t: T }) {
  const mounts = state.openListMounts ?? []
  const selectedMounts = state.settings.enabledDriveMounts ?? mounts.filter(mount => mount.enabled).map(mount => mount.name)
  return <div className="dsh_ref_reference_choices dsh_ref_drive_choices">
    {mounts.length === 0 ? <div className="dsh_ref_empty">{t('cloud.selectionEmpty')}</div> : <div className="dsh_ref_provider_grid dsh_ref_selection_grid">{mounts.map((mount, index) => <article className="dsh_ref_provider dsh_ref_selection_card" style={{ '--dsh-ref-index': index } as CSSProperties} key={mount.id}>
      <div className="dsh_ref_provider_main"><span className="dsh_ref_provider_mark dsh_ref_text_mark">☁</span><div className="dsh_ref_provider_content"><div className="dsh_ref_provider_summary"><h4>{mount.name}</h4><small>{mount.driver} · {mount.status === 'ready' ? t('cloud.ready') : mount.enabled ? t('cloud.error') : t('cloud.disabled')}</small></div></div></div><div className="dsh_ref_provider_foot"><div className="dsh_ref_provider_controls"><label className="dsh_ref_toggle"><DshSwitch checked={selectedMounts.includes(mount.name)} disabled={!mount.enabled} label={t('provider.enabled')} onChange={value => { const enabledDriveMounts = value ? [...new Set([...selectedMounts, mount.name])] : selectedMounts.filter(item => item !== mount.name); void save({ ...state.settings, enabledDriveMounts }) }} /><b>{t('provider.enabled')}</b></label></div></div>
    </article>)}</div>}
  </div>
}

const DEFAULT_AGENT_PATHS: Readonly<Partial<Record<LocalAgent, string>>> = {
  'claude-code': '~/.claude/projects', codex: '~/.codex/sessions', cursor: '~/.cursor/projects', qoder: '~/.qoder/projects',
  reasonix: '~/.reasonix/sessions', openclaw: '~/.openclaw/agents', kimi: '~/.kimi/sessions · ~/.kimi-code/sessions',
  grokbuild: '~/.grok/sessions · ~/.grok/archived_sessions', hermes: '~/.hermes/sessions', 'gemini-cli': '~/.gemini/history',
  pi: '~/.pi/agent/sessions', opencode: '~/.local/share/opencode', mimocode: '~/.local/share/mimocode', zcode: '~/.zcode/cli/db',
}

function AgentCard({ agent, enabled, conversations, status, directory, onEnabled, onPickDirectory, index, t }: { agent: LocalAgent; enabled: boolean; conversations?: number; status?: AgentStats; directory?: string; onEnabled(value: boolean): void; onPickDirectory?(agent: LocalAgent): Promise<void>; index: number; t: T }) {
  const locations = status?.paths?.length ? status.paths : [directory ?? DEFAULT_AGENT_PATHS[agent] ?? (agent === 'chatgpt' ? t('settings.agentExportLocation') : t('settings.agentAutoDiscovery'))]
  return <article className="dsh_ref_provider dsh_ref_agent_provider" data-local-agent={agent} style={{ '--dsh-ref-index': index } as CSSProperties}><div className="dsh_ref_provider_main"><span className="dsh_ref_provider_mark"><AgentLogo agent={agent} /></span><div className="dsh_ref_provider_content"><div className="dsh_ref_provider_summary"><h4>{LOCAL_AGENT_LABEL[agent]}</h4>{status?.unavailable ? <small>{t('settings.agentApiRequired')}</small> : status?.error ? <small title={status.error}>{t('settings.agentScanFailed')}</small> : conversations === undefined ? <small>{t('settings.agentScanning')}</small> : <strong>{conversations}<span>{t('provider.localConversations')}</span></strong>}<details className="dsh_ref_agent_paths"><summary>{t('settings.agentLocations')}</summary>{locations.map(location => <div key={location}>{location}</div>)}</details>{!(status?.readable ?? READABLE_LOCAL_AGENTS.some(kind => kind === agent)) && <small>{t('settings.agentImportOnly')}</small>}</div></div></div><div className="dsh_ref_provider_foot"><div className="dsh_ref_provider_controls"><label className="dsh_ref_toggle"><DshSwitch checked={enabled} label={t('provider.enabled')} onChange={onEnabled} /><b>{t('provider.enabled')}</b></label><Button type="button" onClick={() => { void onPickDirectory?.(agent) }}>{t('settings.agentCustomDirectory')}</Button></div></div></article>
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `≈ ${bytes} B`
  if (bytes < 1024 ** 2) return `≈ ${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 ** 3) return `≈ ${(bytes / 1024 ** 2).toFixed(1)} MiB`
  return `≈ ${(bytes / 1024 ** 3).toFixed(1)} GiB`
}




