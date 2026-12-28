import type { ChatImportCompatibility } from '../chat-import-compatibility.ts'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Button, Checkbox, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import Sortable from 'sortablejs'
import { defaultGroupSettings, defaultPickerSettings, pickerSourceSchema, type ChatProvider, type LocalAgent, type PickerSettings, type PickerSource, type PickerSourceSettings, type SettingsRecord } from '../wire.ts'
import { syncProgressFraction, type AgentStats, type BrowsePage, type BrowserProfile, type Health, type OpenListDriver, type OpenListMount, type OpenListStatus, type PackageUpdateStatus, type ProviderStats, type StorageStats, type SyncStatus } from './remote.ts'
import { PickerSourceLogo } from './provider-icons.tsx'
import type { SetupStage } from './health.ts'
import { MenuPreview } from './menu-preview.tsx'
import { AdvancedSettings, IconColors } from './settings-advanced.tsx'
import { ConnectionProblems } from './settings-connection.tsx'
import { DshMenuSelect, DshSwitch, PROVIDERS, PROVIDER_LABEL, SettingsDisclosure, type T } from './settings-controls.tsx'
import { AgentRows, PlatformRows, listedAgents } from './settings-sources.tsx'
import { HOST_GROUPS, hostSourceLoaded } from './source-registry.ts'

/** Current query/filter/page of the "Manage synced conversations" list, plus its last fetched page. */
export interface BrowseState { query: string; provider?: ChatProvider; offset: number; page?: BrowsePage }
export interface SettingsSnapshot { loadedSources?: readonly string[]; chatImport?: ChatImportCompatibility; chatImportError?: string; settings: SettingsRecord; health?: Health; update?: PackageUpdateStatus; profiles?: readonly BrowserProfile[]; stats?: readonly ProviderStats[]; agentStats?: readonly AgentStats[]; storage?: StorageStats; sync?: SyncStatus; openList?: OpenListStatus; openListDrivers?: readonly OpenListDriver[]; openListMounts?: readonly OpenListMount[]; error?: string; notice?: string; loading?: boolean; browse?: BrowseState; setupStep?: SetupStage }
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
  /** Open the first-run guide again; absent when this build has none. */
  openGuide?(): void
  /** Open a new chat that starts the `reference-source-author` skill. */
  writeSource?(): void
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

type SettingsProps = Omit<PropsRuntime<'settings.section'>, 'useSessionPendingInteraction' | 'useSessions'> & InjectFace<SettingsInjected> & { t: T; releaseIntro?: ReactNode }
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
const SOURCE_KEYS = { commands: 'source.commands', skills: 'source.skills', files: 'source.files', sessions: 'source.sessions', agents: 'source.agents', conversations: 'source.conversations', drives: 'source.drives', plugins: 'source.plugins' } as const
const SOURCE_LOGO = { commands: 'command', skills: 'skill', files: 'file', sessions: 'session', agents: 'agent', conversations: 'globe', drives: 'drive', plugins: 'plugin' } as const
const GITHUB_REPOSITORY_URL = 'https://github.com/Chael-Chael/dsh-reference-anything'
export function ConversationSettings({ useScope, save, sync, tokenConnect, cancel, refresh, refreshOpenList = async () => undefined, quickRefreshOnOpen, setupAll, discoverOpenCli, installOpenCli, useProfile, install, restartDaemon, checkUpdate, installUpdate, refreshChatImport, upgradeChatImport, browse, deleteConversation, clearProvider, clearRemoteMissing, clearOldAccounts, refreshStats, openListInstall = async () => undefined, openListUpgrade = async () => undefined, openListConnectExternal = async () => undefined, openListDisconnect = async () => undefined, openListCreateMount = async () => undefined, openListDisableMount = async () => undefined, openListRemoveMount = async () => undefined, openListReindex = async () => ({ supported: false }), pickCloudDriveDownloadDirectory, pickAgentDirectory, openCloudDriveDownloadDirectory, setGroupPlugin, registeredGroups, writeSource, openGuide, close, releaseIntro, t }: SettingsProps) {
  const state = useScope(value => value)
  const settings = state.settings
  const picker = settings.picker ?? defaultPickerSettings()
  const loaded = state.loadedSources
  /** Built-in groups and the ones other plugins registered, in one list. */
  const extraGroups = registeredGroups?.() ?? []
  const groupRows: ReadonlyArray<{ id: string; builtin?: PickerSource; label: string }> = [
    ...pickerSourceSchema.options.map(id => ({ id, builtin: id, label: t(SOURCE_KEYS[id]) })),
    ...extraGroups.map(group => ({ id: group.id, label: group.label })),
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
  const sourceLoaded = (id: string) => hostSourceLoaded(HOST_GROUPS[id]?.source, loaded)
  const groupOn = (id: string) => pendingGroups[id] ?? (groupSettings(id).enabled && sourceLoaded(id))
  const [busyAction, setBusyAction] = useState<string>()
  const [showReleaseNotes, setShowReleaseNotes] = useState(false)
  const busyActionRef = useRef(false)
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({})
  const toggle = (id: string) => { setOpen(current => ({ ...current, [id]: !current[id] })) }
  const [draggingPicker, setDraggingPicker] = useState<string | undefined>()
  const [hoveredPicker, setHoveredPicker] = useState<string>()
  const [focusedPicker, setFocusedPicker] = useState<string>()
  const pickerListRef = useRef<HTMLDivElement>(null)
  const refocus = useRef<string>()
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
  useEffect(() => {
    if (state.chatImport?.state !== 'installing') return
    const timer = setInterval(() => { void refreshChatImport?.() }, 2_000)
    return () => { clearInterval(timer) }
  }, [state.chatImport?.state, refreshChatImport])
  automaticQuickRefresh.current = quickRefreshOnOpen
  useEffect(() => {
    if (!state.loading) void automaticQuickRefresh.current?.()
  }, [state.loading])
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
  const runAction = (name: string, action: () => Promise<void>) => {
    if (busyActionRef.current || state.loading) return
    busyActionRef.current = true
    setBusyAction(name)
    void action().finally(() => { busyActionRef.current = false; setBusyAction(undefined) })
  }
  const setAgentEnabled = (agent: LocalAgent, value: boolean) => {
    const next = value ? [...new Set([...settings.enabledAgents, agent])] : settings.enabledAgents.filter(item => item !== agent)
    void save({ ...settings, enabledAgents: next })
  }
  const savePicker = (next: PickerSettings) => { void save({ ...settings, picker: next }) }
  const withGroup = (base: PickerSettings, id: string, patch: Partial<PickerSourceSettings>): PickerSettings => (pickerSourceSchema.options as readonly string[]).includes(id)
    ? { ...base, [id]: { ...base[id as PickerSource], ...patch } }
    : { ...base, groups: { ...(base.groups ?? {}), [id]: { ...groupSettings(id), ...(base.groups?.[id] ?? {}), ...patch } } }
  const patchPicker = (id: string, patch: Partial<PickerSourceSettings>) => { savePicker(withGroup(picker, id, patch)) }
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
  const ordered = [...groupRows].sort((a, b) => groupSettings(a.id).order - groupSettings(b.id).order)
  const reorderPicker = (order: readonly string[]) => {
    const current = ordered.map(row => row.id)
    const ids = [...order, ...current.filter(id => !order.includes(id))]
    if (ids.length !== current.length || ids.every((id, index) => id === current[index])) return
    savePicker(ids.reduce((next, id, index) => withGroup(next, id, { order: index }), picker))
  }
  const moveRow = (id: string, step: -1 | 1) => {
    const ids = ordered.map(row => row.id)
    const from = ids.indexOf(id)
    if (from + step < 0 || from + step >= ids.length) return
    ids.splice(from + step, 0, ...ids.splice(from, 1))
    refocus.current = id
    reorderPicker(ids)
  }
  // Moving the row in the document takes the focus away from its handle.
  useEffect(() => {
    if (!refocus.current) return
    const row = Array.from(pickerListRef.current?.children ?? []).find(item => item.getAttribute('data-picker-id') === refocus.current)
    refocus.current = undefined
    row?.querySelector<HTMLElement>('.dsh_ref_picker_drag_handle')?.focus()
  }, [settings.picker])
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
        const order = Array.from(event.to.children)
          .map(item => item.getAttribute('data-picker-id'))
          .filter((id): id is string => groupRows.some(source => source.id === id))
        reorderPicker(order)
        setDraggingPicker(undefined)
      },
    })
    return () => { sortable.destroy() }
  }, [picker])

  /** What a source shows when it is opened. Rendered only then, so a closed source asks the Host for nothing. */
  const details: Readonly<Record<string, () => ReactNode>> = {
    agents: () => <AgentRows state={state} onEnabled={setAgentEnabled} onPickDirectory={pickAgentDirectory} installing={busyAction === 'chat-import-upgrade'} install={upgradeChatImport && (() => { runAction('chat-import-upgrade', upgradeChatImport) })} recheck={refreshChatImport && (() => { runAction('chat-import-check', refreshChatImport) })} t={t} />,
    drives: () => <CloudDrives state={state} save={save} refreshOpenList={refreshOpenList} install={openListInstall} upgrade={openListUpgrade} connect={openListConnectExternal} disconnect={openListDisconnect} createMount={openListCreateMount} disableMount={openListDisableMount} removeMount={openListRemoveMount} reindexMount={openListReindex} t={t} />,
    conversations: () => <PlatformRows state={state} save={save} sync={sync} cancel={cancel} tokenConnect={tokenConnect} clearProvider={clearProvider} useProfile={useProfile} t={t}
      problems={<ConnectionProblems state={state} busyAction={busyAction} runAction={runAction} refresh={refresh} setupAll={setupAll} discoverOpenCli={discoverOpenCli} installOpenCli={installOpenCli} useProfile={useProfile} install={install} restartDaemon={restartDaemon} t={t} />}
      manage={<ManageConversations state={state} syncing={state.sync?.status === 'running'} browse={browse} deleteConversation={deleteConversation} clearRemoteMissing={clearRemoteMissing} clearOldAccounts={clearOldAccounts} t={t} />} />,
  }
  const update = state.update
  const notesButton = update?.releaseNotes && <Button type="button" aria-expanded={showReleaseNotes} onClick={() => { setShowReleaseNotes(value => !value) }}>{t(showReleaseNotes ? 'settings.hideReleaseNotes' : 'settings.showReleaseNotes')}</Button>
  const notes = showReleaseNotes && update?.releaseNotes && <div className="dsh_ref_update_notes"><div className="dsh_ref_update_markdown"><ReactMarkdown disallowedElements={['img']} components={{ a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" /> }}>{update.releaseNotes}</ReactMarkdown></div>{update.releaseUrl && <a href={update.releaseUrl} target="_blank" rel="noreferrer">{t('settings.fullReleaseNotes')}</a>}</div>
  return <section className="dsh_ref_settings">
    <div className="dsh_ref_notice_layer">{state.notice && <div className="dsh_ref_notice" role="status">{state.notice}</div>}</div>
    <header className="dsh_ref_header">
      <span className="dsh_ref_preview_caption">{t('preview.title')}</span>
      <div className="dsh_ref_icon_options">
        {picker.iconStyle === 'vivid' && <IconColors picker={picker} onChange={patch => { savePicker({ ...picker, ...patch }) }} t={t} />}
        <label className="dsh_ref_line_control">Kubai Icons<DshSwitch label="Kubai Icons" checked={picker.iconStyle === 'vivid'} onChange={on => { savePicker({ ...picker, iconStyle: on ? 'vivid' : 'minimal' }) }} /></label>
      </div>
    </header>
    {update?.updateAvailable && <section className="dsh_ref_update_bar is_available" aria-label={t('settings.updateTitle')}>
      <strong>{t('settings.updateAvailable', { version: update.latestVersion })}</strong>
      <div className="dsh_ref_update_actions">{notesButton}<Button className="is_primary" type="button" disabled={Boolean(busyAction)} onClick={() => {
        if (window.confirm(t('settings.updateConfirm', { version: update.latestVersion }))) runAction('package-update', installUpdate)
      }}>{busyAction === 'package-update' ? t('settings.updating') : t('settings.updateNow', { version: update.latestVersion })}</Button></div>
      {notes}
    </section>}
    <MenuPreview groups={ordered.map(row => ({ ...row, ...groupSettings(row.id), enabled: groupOn(row.id) }))} settings={settings} displayMode={picker.displayMode} active={draggingPicker ?? hoveredPicker ?? focusedPicker} t={t} />
    <div className="dsh_ref_workspace">
      {state.error && <div className="dsh_ref_error" role="alert"><strong>{t('settings.actionFailed')}</strong><span>{state.error}</span></div>}
      <div className="dsh_ref_picker_list" ref={pickerListRef}>{ordered.map(row => {
        const pending = pendingGroups[row.id]
        const detail = details[row.id] && sourceLoaded(row.id) ? details[row.id] : undefined
        const expanded = detail !== undefined && Boolean(open[row.id])
        return <div className={`dsh_ref_picker_row${draggingPicker === row.id ? ' is_dragging' : ''}`} data-picker-id={row.id} key={row.id} onPointerEnter={() => { setHoveredPicker(row.id) }} onPointerLeave={() => { setHoveredPicker(undefined) }} onFocus={() => { setFocusedPicker(row.id) }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedPicker(undefined) }}>
          <div className="dsh_ref_picker_order"><button className="dsh_ref_picker_drag_handle" type="button" aria-label={t('page.reorder', { item: row.label })} onKeyDown={event => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            moveRow(row.id, event.key === 'ArrowUp' ? -1 : 1)
          }}><span aria-hidden="true">⠿</span></button></div>
          <label data-kubai-trigger="" className={`dsh_ref_picker_toggle${pending !== undefined ? ' is_pending' : ''}`} aria-busy={pending !== undefined}><PickerSourceLogo kind={row.builtin ? SOURCE_LOGO[row.builtin] : 'plugin'} /><span><b>{row.label}{HOST_GROUPS[row.id] ? <em className="dsh_ref_source_badge" title={t('settings.pluginBadgeTitle', { row: HOST_GROUPS[row.id]!.row })}>{t('settings.pluginBadge')}</em> : !row.builtin && <em className="dsh_ref_source_badge is_external" title={t('settings.pluginBadgeThirdParty')}>{t('settings.externalBadge')}</em>}</b>{pending !== undefined && <small role="status">{t(pending ? 'settings.sourceEnabling' : 'settings.sourceDisabling')}</small>}</span><DshSwitch checked={groupOn(row.id)} disabled={pending !== undefined} label={row.label} onChange={value => { void setGroupOn(row.id, value) }} />{detail && <Button className="dsh_ref_picker_expand" type="button" aria-label={t('page.details', { item: row.label })} aria-expanded={expanded} aria-controls={`dsh-ref-details-${row.id}`} onClick={() => { toggle(row.id) }}><span className="dsh_ref_collapsible_chevron" aria-hidden="true"/></Button>}</label>
          {expanded && <div className={`dsh_ref_picker_details${pending === false ? ' is_source_pending' : ''}`} id={`dsh-ref-details-${row.id}`}>{detail()}</div>}
        </div>
      })}
      {writeSource && <div data-kubai-trigger="" className="dsh_ref_picker_row dsh_ref_locked_source"><RimLight /><div className="dsh_ref_picker_order" aria-hidden="true"><PickerSourceLogo kind="whale" size={16} /></div><div className="dsh_ref_picker_toggle"><span><b>{t('settings.writeSourceTitle')}<em className="dsh_ref_source_badge dsh_ref_locked_badge">{t('settings.lockedBadge')}</em></b><small>{t('settings.writeSourceDetail')}</small></span><Button type="button" onClick={() => { writeSource(); close?.() }}>{t('settings.writeSourceTry')}</Button></div></div>}</div>
      <SettingsDisclosure className="dsh_ref_advanced" title={t('page.advanced')} open={Boolean(open.advanced)} onToggle={() => { toggle('advanced') }}>
        {open.advanced && <AdvancedSettings state={state} picker={picker} groups={ordered.map(row => ({ ...row, shortcut: groupSettings(row.id).shortcut }))} agents={listedAgents(state.agentStats, settings.agentDirectories)} sourceOn={groupOn} save={save} patchGroup={patchPicker} refresh={refresh} pickDownloadDirectory={pickCloudDriveDownloadDirectory} openDownloadDirectory={openCloudDriveDownloadDirectory} t={t} />}
      </SettingsDisclosure>
    </div>
    <footer className="dsh_ref_footer">
      {update?.currentVersion && <span>v{update.currentVersion}</span>}
      <Button type="button" disabled={Boolean(busyAction)} onClick={() => { runAction('update-check', checkUpdate) }}>{busyAction === 'update-check' ? t('settings.checkingUpdate') : t('settings.checkUpdate')}</Button>
      {update?.error && <small className="dsh_ref_line_error" role="status" title={update.error}>{t('settings.updateCheckFailed')}</small>}
      {!update?.updateAvailable && notesButton}
      {releaseIntro}
      {openGuide && <Button type="button" onClick={openGuide}>{t('page.guide')}</Button>}
      <a className="dsh_ref_button is_github" href={GITHUB_REPOSITORY_URL} target="_blank" rel="noreferrer">{t('settings.github')}</a>
    </footer>
    {!update?.updateAvailable && notes}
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
export function CloudDrives({ state, save, refreshOpenList, install, upgrade, connect, disconnect, createMount, disableMount, removeMount, reindexMount, t }: {
  state: SettingsSnapshot; refreshOpenList(polling?: boolean): Promise<void>; install(): Promise<void>; upgrade(rollback?: boolean): Promise<void>
  save(value: SettingsRecord): Promise<boolean | void>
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
  const status = state.openList
  const drivers = state.openListDrivers ?? []
  const quickDrivers = drivers.filter(item => item.quickAuth === true)
  const quickDriver = quickDrivers.find(item => item.name === quickDriverName) ?? quickDrivers[0]
  const quickGuide = apiPagesProviderGuide(quickDriver?.name ?? '')
  const driver = drivers.find(item => item.name === driverName) ?? drivers[0]
  const mountNames = (state.openListMounts ?? []).map(item => item.name)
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
  return <section className="dsh_ref_cloud" aria-label={t('cloud.title')}>
    {status && <span className="dsh_ref_health dsh_ref_cloud_status">{t(`cloud.state.${optimisticState ?? status.state}` as keyof typeof import('./locale.ts').zh)}</span>}
    <p className="dsh_ref_auto_note">{t('cloud.license')} <a href="https://github.com/OpenListTeam/OpenList/tree/v4.2.2" target="_blank" rel="noreferrer">{t('cloud.source')}</a></p>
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `≈ ${bytes} B`
  if (bytes < 1024 ** 2) return `≈ ${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 ** 3) return `≈ ${(bytes / 1024 ** 2).toFixed(1)} MiB`
  return `≈ ${(bytes / 1024 ** 3).toFixed(1)} GiB`
}




