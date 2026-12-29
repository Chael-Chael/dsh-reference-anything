/** What a source row shows when it is opened: its Agents, or its web platforms. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { useId, useRef, useState, type ReactNode } from 'react'
import { ALL_LOCAL_AGENTS, LOCAL_AGENT_LABEL, READABLE_LOCAL_AGENTS, type ChatProvider, type LocalAgent, type SettingsRecord } from '../wire.ts'
import type { SettingsSnapshot } from './components.tsx'
import { AgentLogo, ProviderLogo } from './provider-icons.tsx'
import type { AgentStats, ProviderStats, SyncStatus } from './remote.ts'
import { ActionMenu, DshMenuSelect, DshSwitch, PROVIDERS, PROVIDER_LABEL, SettingRow, type T } from './settings-controls.tsx'

/** Agents found on this computer, or pointed to by the user. Off ones stay listed, so they can be switched on again. */
export function listedAgents(stats: readonly AgentStats[] | undefined, directories: SettingsRecord['agentDirectories']): LocalAgent[] {
  const rows = new Map(stats?.map(row => [row.agent, row]))
  return ALL_LOCAL_AGENTS.filter(agent => Boolean(directories?.[agent]) || rows.get(agent)?.detected === true || (rows.get(agent)?.conversations ?? 0) > 0)
}

export function AgentRows({ state, onEnabled, onPickDirectory, install, installing, recheck, t }: { state: SettingsSnapshot; onEnabled(agent: LocalAgent, value: boolean): void; onPickDirectory?(agent: LocalAgent): Promise<void>; /** Install or upgrade Chat Import; absent when DSH cannot. */ install?(): void; installing: boolean; recheck?(): void; t: T }) {
  const { settings, agentStats: stats, chatImport } = state
  const shown = listedAgents(stats, settings.agentDirectories)
  const importError = state.chatImportError || chatImport?.error
  const [showIdle, setShowIdle] = useState(false)
  /** Agents seen with chats stay in place while the list is open, so switching one off does not move it away. */
  const kept = useRef(new Set<LocalAgent>())
  for (const agent of shown) {
    const row = stats?.find(item => item.agent === agent)
    if ((row?.conversations ?? 0) > 0 || row?.error || row?.unavailable || settings.agentDirectories?.[agent]) kept.current.add(agent)
  }
  const idle = shown.filter(agent => !kept.current.has(agent))
  const folds = idle.length > 2 && idle.length < shown.length
  const visible = folds ? [...shown.filter(agent => kept.current.has(agent)), ...(showIdle ? idle : [])] : shown
  const rowOf = (agent: LocalAgent) => stats?.find(item => item.agent === agent)
  const problemOf = (agent: LocalAgent) => {
    const row = rowOf(agent)
    if (!row || !settings.enabledAgents.includes(agent)) return undefined
    return row.unavailable ? t('settings.agentApiRequired') : row.error ? t('settings.agentScanFailed') : undefined
  }
  /** One line for one Agent: its name, then what is wrong or how many chats it has. */
  const about = (agent: LocalAgent) => {
    const row = rowOf(agent)
    const importOnly = row && !(row.readable ?? READABLE_LOCAL_AGENTS.some(kind => kind === agent))
    return [LOCAL_AGENT_LABEL[agent], ...(row && settings.enabledAgents.includes(agent) ? [problemOf(agent) ?? t('page.chats', { count: row.conversations.toLocaleString() }), ...(importOnly && !problemOf(agent) ? [t('settings.agentImportOnly')] : [])] : [])].join(' · ')
  }
  const [looked, setLooked] = useState<LocalAgent>()
  const captionId = useId()
  /** The Agent under the pointer or focus; otherwise the first one that needs attention. */
  const captionAgent = looked ?? visible.find(agent => problemOf(agent) !== undefined)
  const total = shown.reduce((sum, agent) => sum + (settings.enabledAgents.includes(agent) ? rowOf(agent)?.conversations ?? 0 : 0), 0)
  return <>
    {!stats && <p className="dsh_ref_line_status" role="status">{t('settings.agentScanning')}</p>}
    <div className="dsh_ref_agents">{visible.map(agent => {
      const row = rowOf(agent)
      const enabled = settings.enabledAgents.includes(agent)
      const problem = problemOf(agent)
      return <button key={agent} type="button" role="switch" aria-checked={enabled} aria-label={LOCAL_AGENT_LABEL[agent]} aria-describedby={looked === agent ? captionId : undefined} data-local-agent={agent} data-problem={Boolean(problem) || undefined} title={[about(agent), row?.error, ...(row?.paths?.length ? row.paths : [settings.agentDirectories?.[agent]])].filter(Boolean).join('\n')} onClick={() => { onEnabled(agent, !enabled) }} onPointerEnter={() => { setLooked(agent) }} onPointerLeave={() => { setLooked(undefined) }} onFocus={() => { setLooked(agent) }} onBlur={() => { setLooked(undefined) }}><AgentLogo agent={agent} size={20} /></button>
    })}{folds && <button type="button" className="is_fold" aria-expanded={showIdle} aria-label={t(showIdle ? 'page.agentsIdleHide' : 'page.agentsIdle', { count: idle.length })} title={t(showIdle ? 'page.agentsIdleHide' : 'page.agentsIdle', { count: idle.length })} onClick={() => { setShowIdle(value => !value) }}>{showIdle ? '−' : `+${idle.length}`}</button>}</div>
    <div className="dsh_ref_agents_foot">
      <small id={captionId} className={captionAgent !== undefined && problemOf(captionAgent) ? 'dsh_ref_line_error' : undefined}>{captionAgent !== undefined ? about(captionAgent) : stats && t('page.agentsHint', { count: total.toLocaleString() })}</small>
      {onPickDirectory && <ActionMenu label={t('page.agentAdd')} items={[...ALL_LOCAL_AGENTS.filter(agent => !shown.includes(agent)), ...shown].map(agent => ({ id: agent, label: LOCAL_AGENT_LABEL[agent] }))} onSelect={agent => { void onPickDirectory(agent as LocalAgent) }} />}
    </div>
    {chatImport && chatImport.state !== 'ready' && <SettingRow label={t(chatImport.canUpgrade ? 'page.chatImportRequired' : `chatImport.${chatImport.state}`, { version: chatImport.version || '—' })} note={importError && <small className="dsh_ref_line_error" role="alert">{importError}</small>}>
      {chatImport.canUpgrade && install && <Button type="button" disabled={installing} onClick={install}>{t(installing ? 'chatImport.upgrading' : chatImport.version ? 'chatImport.upgrade' : 'chatImport.install')}</Button>}
      {!chatImport.canUpgrade && chatImport.state !== 'installing' && recheck && <Button type="button" onClick={recheck}>{t('chatImport.recheck')}</Button>}
    </SettingRow>}
  </>
}

const TOKEN_PROVIDERS = ['deepseek', 'kimi', 'qwen', 'qianwen', 'doubao'] as const
export type TokenProvider = typeof TOKEN_PROVIDERS[number]
export const isTokenProvider = (provider: ChatProvider): provider is TokenProvider => (TOKEN_PROVIDERS as readonly string[]).includes(provider)

type SyncProgressRow = SyncStatus['providerProgress'][number]

export function PlatformRow({ provider, progress, stats, busy, syncDisabled = false, enabled, connected, working = false, onEnabled, onSync, onClear, onTokenConnect, t }: {
  provider: ChatProvider; progress?: SyncProgressRow; stats?: ProviderStats; busy: boolean; syncDisabled?: boolean; enabled: boolean; connected?: boolean; working?: boolean
  onEnabled(value: boolean): void; onSync(mode: 'incremental' | 'full'): void; onClear(): void; onTokenConnect?(disconnect: boolean): void; t: T
}) {
  const label = PROVIDER_LABEL[provider]
  // A job that ended while this source was still running was cancelled.
  const phase = progress && !busy && (progress.phase === 'listing' || progress.phase === 'syncing') ? 'cancelled' : progress?.phase
  const percent = phase === 'complete' ? 100 : progress && progress.total > 0 ? Math.min(100, Math.max(0, progress.completed / progress.total * 100)) : 0
  const progressText = !progress ? '' : phase === 'listing' ? t('sync.progressSourceListing') : `${t(`sync.${phase === 'syncing' ? 'running' : phase}` as 'sync.running')} · ${progress.completed}/${progress.total}`
  const act = (id: string) => {
    if (id === 'sync') onSync('incremental')
    else if (id === 'full') { if (window.confirm(t('provider.fullConfirm', { provider: label }))) onSync('full') }
    else if (id === 'clear') onClear()
    else onTokenConnect?.(id === 'disconnect')
  }
  return <div className={`dsh_ref_platform dsh_ref_provider_${provider}`} data-platform={provider} title={stats?.lastSyncedAt ? t('provider.lastUpdated', { date: new Date(stats.lastSyncedAt).toLocaleString() }) : undefined}>
    <SettingRow icon={<ProviderLogo provider={provider} />} label={label} note={<>
      {progress && <small role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={phase === 'listing' ? undefined : Math.round(percent)} aria-valuetext={progressText}>{progressText}</small>}
      {progress?.error && <small className="dsh_ref_line_error">{progress.error}</small>}
      {working && <small role="status">{t('provider.tokenWorking')}</small>}
    </>}>
      <small className="dsh_ref_line_count">{(stats?.conversations ?? 0).toLocaleString()}</small>
      <ActionMenu className="dsh_ref_line_more" label={<span aria-hidden="true">⋯</span>} ariaLabel={t('page.more', { name: label })} disabled={working} onSelect={act} items={[
        { id: 'sync', label: t('provider.syncNow'), disabled: busy || syncDisabled || !enabled },
        { id: 'full', label: t('provider.fullResync'), disabled: busy || syncDisabled || !enabled },
        ...(onTokenConnect ? [{ id: 'connect', label: t(connected ? 'provider.tokenReconnect' : 'provider.tokenConnect'), disabled: busy }, ...(connected ? [{ id: 'disconnect', label: t('provider.tokenDisconnect'), disabled: busy }] : [])] : []),
        { id: 'clear', label: t('storage.clearProvider'), danger: true, disabled: busy || !stats?.conversations },
      ]} />
      <DshSwitch checked={enabled} label={label} onChange={onEnabled} />
    </SettingRow>
    {progress && phase !== 'complete' && <div className={`dsh_ref_platform_progress${phase === 'listing' ? ' is_listing' : ''}`} style={{ width: phase === 'listing' ? '30%' : `${percent}%` }} aria-hidden="true" />}
  </div>
}

export interface PlatformRowsProps {
  state: SettingsSnapshot
  save(value: SettingsRecord): Promise<boolean | void>
  sync(providers: ChatProvider[], mode: 'incremental' | 'full'): Promise<void>
  cancel(): Promise<void>
  tokenConnect?(provider: TokenProvider, disconnect: boolean): Promise<void>
  clearProvider(provider: ChatProvider): Promise<void>
  useProfile(profile: string): Promise<void>
  /** What stops the browser connection from working, with its repairs. */
  problems?: ReactNode
  /** The list of synced chats, opened on request. */
  manage: ReactNode
  t: T
}

export function PlatformRows({ state, save, sync, cancel, tokenConnect, clearProvider, useProfile, problems, manage, t }: PlatformRowsProps) {
  const { settings } = state
  const [working, setWorking] = useState<ChatProvider>()
  const [managing, setManaging] = useState(false)
  const running = state.sync?.status === 'running'
  const connected = (provider: ChatProvider) => isTokenProvider(provider) && Boolean(settings.tokenAccounts?.[provider])
  const stats = (provider: ChatProvider) => state.stats?.find(row => row.provider === provider)
  const blocked = (provider: ChatProvider) => state.health?.extensionCompatible === false && !connected(provider)
  const shown = PROVIDERS.filter(provider => settings.enabledProviders.includes(provider) || connected(provider) || (stats(provider)?.conversations ?? 0) > 0)
  const rest = PROVIDERS.filter(provider => !shown.includes(provider))
  const profiles = state.profiles?.filter(profile => profile.connected) ?? []
  const setEnabled = (provider: ChatProvider, value: boolean) => save({ ...settings, enabledProviders: value ? [...new Set([...settings.enabledProviders, provider])] : settings.enabledProviders.filter(item => item !== provider) })
  const connect = async (provider: ChatProvider, disconnect = false) => {
    if (working) return
    setWorking(provider)
    try {
      if (tokenConnect && isTokenProvider(provider)) await tokenConnect(provider, disconnect)
      else if (await setEnabled(provider, true) !== false) await sync([provider], 'incremental')
    } finally { setWorking(undefined) }
  }
  const setHistoryMode = (historyMode: SettingsRecord['historyMode']) => {
    if (historyMode === 'metadata-only' && !window.confirm(t('page.storeTextOff'))) return
    void save({ ...settings, historyMode })
  }
  const historyDays = settings.syncHistoryDays
  const dayChoices = [30, 90, 365, ...(historyDays === null || [30, 90, 365].includes(historyDays) ? [] : [historyDays])].sort((left, right) => left - right)
  const setHistoryDays = (value: string) => {
    const days = value === '' ? null : Number(value)
    if (days === historyDays) return
    if (days !== null && (historyDays === null || days < historyDays) && !window.confirm(t('page.historyShorter', { days }))) return
    void save({ ...settings, syncHistoryDays: days })
  }
  return <>
    {problems}
    {shown.map(provider => <PlatformRow key={provider} provider={provider} progress={state.sync?.providerProgress.find(row => row.provider === provider)} stats={stats(provider)} busy={running} syncDisabled={blocked(provider)}
      enabled={settings.enabledProviders.includes(provider)} connected={connected(provider)} working={working === provider} onEnabled={value => { void setEnabled(provider, value) }} onSync={mode => { void sync([provider], mode) }}
      onClear={() => { if (window.confirm(t('storage.clearProviderConfirm', { provider: PROVIDER_LABEL[provider] }))) void clearProvider(provider) }}
      onTokenConnect={tokenConnect && isTokenProvider(provider) ? disconnect => { void connect(provider, disconnect) } : undefined} t={t} />)}
    {state.sync?.error && <p className="dsh_ref_line_error" role="alert">{state.sync.error}</p>}
    <div className="dsh_ref_line_actions">
      {working && !shown.includes(working) && <small role="status">{PROVIDER_LABEL[working]} · {t('provider.tokenWorking')}</small>}
      {running ? <Button className="is_danger" type="button" onClick={() => { void cancel() }}>{t('settings.cancel')}</Button>
        : settings.enabledProviders.length > 0 && <Button type="button" disabled={settings.enabledProviders.some(blocked)} onClick={() => { void sync(settings.enabledProviders, 'incremental') }}>{t('settings.syncAll')}</Button>}
      {rest.length > 0 && <ActionMenu label={t('page.connect')} disabled={working !== undefined || state.loading} items={rest.map(provider => ({ id: provider, label: PROVIDER_LABEL[provider], icon: <ProviderLogo provider={provider} /> }))} onSelect={provider => { void connect(provider as ChatProvider) }} />}
    </div>
    {profiles.length > 1 && <SettingRow label={t('page.browser')}><DshMenuSelect ariaLabel={t('page.browser')} value={profiles.find(profile => profile.id === settings.profile || profile.alias === settings.profile)?.id ?? ''} options={[...(profiles.some(profile => profile.id === settings.profile || profile.alias === settings.profile) ? [] : [{ value: '', label: settings.profile || t('settings.default') }]), ...profiles.map(profile => ({ value: profile.id, label: profile.alias || profile.id }))]} onChange={profile => { if (profile) void useProfile(profile) }} /></SettingRow>}
    <SettingRow label={t('page.autoSync')}><DshSwitch checked={settings.autoSync || settings.syncOnStartup} label={t('page.autoSync')} onChange={on => { void save({ ...settings, autoSync: on, syncOnStartup: on }) }} /></SettingRow>
    <SettingRow label={t('page.storeText')}><DshSwitch checked={settings.historyMode === 'offline-mirror'} label={t('page.storeText')} onChange={on => { setHistoryMode(on ? 'offline-mirror' : 'metadata-only') }} /></SettingRow>
    <SettingRow label={t('page.thinking')}><DshSwitch checked={settings.includeThinking} label={t('page.thinking')} onChange={includeThinking => { void save({ ...settings, includeThinking }) }} /></SettingRow>
    <SettingRow label={t('page.historyDays')}><DshMenuSelect ariaLabel={t('page.historyDays')} value={historyDays === null ? '' : String(historyDays)} options={[...dayChoices.map(days => ({ value: String(days), label: days === 365 ? t('page.oneYear') : t('page.days', { days }) })), { value: '', label: t('page.noLimit') }]} onChange={setHistoryDays} /></SettingRow>
    {shown.length > 0 && <div className="dsh_ref_line_actions"><Button type="button" aria-expanded={managing} onClick={() => { setManaging(value => !value) }}>{t('page.manage')}</Button></div>}
    {managing && manage}
  </>
}
