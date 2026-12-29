/** Repairs for the browser connection that platforms without a stored token need. Shows nothing while it works. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useState, type ReactNode } from 'react'
import type { SettingsSnapshot } from './components.tsx'
import { OPENCLI_EXTENSION_STORE_URL, OPENCLI_RELEASES_URL, adapterStateDetail, daemonStateDetail, extensionStateDetail, openCliStateDetail, openExtensionStore } from './health.ts'
import { DshMenuSelect, type T } from './settings-controls.tsx'
import { isTokenProvider } from './settings-sources.tsx'

export interface ConnectionProblemsProps {
  state: SettingsSnapshot
  /** The page runs one action at a time; `busyAction` names it. */
  busyAction?: string
  runAction(name: string, action: () => Promise<void>): void
  refresh(): Promise<void>
  setupAll(extensionPageOpened: boolean): Promise<void>
  discoverOpenCli(): Promise<void>
  installOpenCli(): Promise<void>
  useProfile(profile: string): Promise<void>
  install(): Promise<void>
  restartDaemon(): Promise<void>
  t: T
}

export function ConnectionProblems({ state, busyAction, runAction, refresh, setupAll, discoverOpenCli, installOpenCli, useProfile, install, restartDaemon, t }: ConnectionProblemsProps) {
  const [storeBlocked, setStoreBlocked] = useState(false)
  const [extensionPage, setExtensionPage] = useState(OPENCLI_EXTENSION_STORE_URL)
  const [repairProfile, setRepairProfile] = useState('')
  const { health, settings } = state
  const connectedProfiles = state.profiles?.filter(item => item.connected) ?? []
  useEffect(() => {
    if (!connectedProfiles.some(item => item.id === repairProfile)) setRepairProfile(connectedProfiles[0]?.id ?? '')
  }, [state.profiles, repairProfile])
  const needed = settings.enabledProviders.some(provider => !(isTokenProvider(provider) && settings.tokenAccounts?.[provider]))
  if (!needed || !health || state.loading) return null

  const opencliReady = Boolean(health.version && health.opencliCompatible)
  const daemonReady = Boolean(health.daemonRunning && !health.daemonStale)
  const incompatible = health.extensionCompatible === false
  const extensionUpdate = Boolean(health.extensionConnected && health.extensionUpdateAvailable && !incompatible)
  const extensionUnknown = Boolean(health.extensionConnected && !health.extensionVersion)
  const extensionReady = Boolean(health.extensionConnected && health.connectivityOk && !incompatible && !extensionUnknown)
  /** Connected, but the quiet check on opening the page does not try the connection. */
  const extensionUnverified = Boolean(!incompatible && health.extensionConnected && (!health.connectivityChecked || extensionUnknown))
  const adapterReady = Boolean(health.pluginInstalled && health.adapterCompatible)
  const extensionFine = !extensionUpdate && !extensionUnknown && (extensionReady || extensionUnverified)
  if (opencliReady && daemonReady && extensionFine && adapterReady && !storeBlocked && busyAction !== 'setup') return null

  const busy = Boolean(busyAction)
  const openStore = (url = OPENCLI_EXTENSION_STORE_URL): boolean => {
    setExtensionPage(url)
    const opened = openExtensionStore(url)
    setStoreBlocked(!opened)
    return opened
  }
  const needsProfile = health.extensionState === 'profile-required' || health.extensionState === 'profile-disconnected'
  const profileControl = needsProfile && connectedProfiles.length > 0 ? <div className="dsh_ref_check_profile">
    <DshMenuSelect ariaLabel={t('settings.profileRecoveryChoice')} value={repairProfile} options={connectedProfiles.map(item => ({ value: item.id, label: item.alias || item.id }))} onChange={setRepairProfile} />
    <Button type="button" disabled={!repairProfile || busy} onClick={() => { runAction('profile', () => useProfile(repairProfile)) }}>{busyAction === 'profile' ? t('settings.applying') : t('settings.useProfile')}</Button>
  </div> : undefined
  const offerUpgrade = opencliReady && (incompatible || extensionUpdate)
  let extensionActionLabel: string | undefined
  let extensionAction: (() => void) | undefined
  if (!opencliReady) {
    extensionActionLabel = t('settings.installOpenCli'); extensionAction = () => { runAction('opencli', installOpenCli) }
  } else if (incompatible || extensionUpdate) {
    extensionActionLabel = t('settings.openExtensionStore'); extensionAction = () => { openStore() }
  } else if (extensionUnknown && daemonReady) {
    extensionActionLabel = t('settings.recheck'); extensionAction = () => { runAction('refresh', refresh) }
  } else if (!daemonReady || Boolean(health.extensionConnected && health.connectivityChecked && !health.connectivityOk)) {
    extensionActionLabel = t('settings.restartDaemon'); extensionAction = () => { runAction('daemon', restartDaemon) }
  } else if (health.extensionState === 'disconnected' || (needsProfile && !profileControl)) {
    extensionActionLabel = t('settings.openExtensionStore'); extensionAction = () => { runAction('extension', async () => { openStore() }) }
  }
  const extensionSecondaryLabel = offerUpgrade ? t('settings.openExtensionReleases')
    : health.extensionState === 'disconnected' && daemonReady ? t('settings.restartDaemon') : undefined
  return <div className="dsh_ref_connection">
    {!opencliReady && <CheckRow label="OpenCLI" detail={openCliStateDetail(health, t)}
      actionLabel={!health.version ? t('settings.installOpenCli') : t('settings.upgradeOpenCli')} actionBusy={busyAction === 'opencli'} disabled={busy} onAction={() => { runAction('opencli', installOpenCli) }}
      secondaryLabel={t('settings.findOpenCli')} onSecondary={() => { runAction('discover', discoverOpenCli) }} />}
    {opencliReady && !daemonReady && <CheckRow label={t('check.browserBridge')} detail={daemonStateDetail(health, t)}
      actionLabel={t('settings.restartDaemon')} actionBusy={busyAction === 'daemon'} disabled={busy} onAction={() => { runAction('daemon', restartDaemon) }} />}
    {!extensionFine && <CheckRow label={t('check.browserExtension')} detail={extensionStateDetail(health, t)} warning={extensionUpdate} neutral={extensionUnknown}
      actionLabel={extensionActionLabel} actionBusy={busyAction === 'extension' || busyAction === 'daemon' || busyAction === 'opencli'} disabled={busy} onAction={extensionAction}
      secondaryLabel={extensionSecondaryLabel} onSecondary={extensionSecondaryLabel ? () => { if (offerUpgrade) openStore(OPENCLI_RELEASES_URL); else runAction('daemon', restartDaemon) } : undefined}
      control={profileControl} />}
    {opencliReady && !adapterReady && <CheckRow label={t('check.conversationAdapter')} detail={adapterStateDetail(health, t)}
      actionLabel={health.pluginInstalled ? t('settings.repairAdapter') : t('settings.install')} actionBusy={busyAction === 'adapter'} disabled={busy} onAction={() => { runAction('adapter', install) }} />}
    {storeBlocked && <p className="dsh_ref_line_error" role="alert">{t('settings.extensionStoreBlocked')} <a href={extensionPage} target="_blank" rel="noreferrer">{t(extensionPage === OPENCLI_RELEASES_URL ? 'settings.openExtensionReleases' : 'settings.openExtensionStore')}</a></p>}
    <div className="dsh_ref_line_actions">
      {busyAction === 'setup' && state.setupStep && <small role="status">{t(`settings.setupStep.${state.setupStep}` as keyof typeof import('./locale.ts').zh)}</small>}
      <Button type="button" disabled={busy} onClick={() => { runAction('refresh', refresh) }}>{busyAction === 'refresh' ? t('settings.checking') : t('settings.recheck')}</Button>
      <Button className="is_primary" type="button" disabled={busy} onClick={() => { const opened = health.extensionConnected ? true : openStore(); runAction('setup', () => setupAll(opened)) }}>{busyAction === 'setup' ? t('settings.settingUp') : t('settings.oneClickSetup')}</Button>
    </div>
  </div>
}

function CheckRow({ label, detail, warning = false, neutral = false, actionLabel, secondaryLabel, actionBusy, disabled, onAction, onSecondary, control }: {
  label: string; detail: string; warning?: boolean; neutral?: boolean; actionLabel?: string; secondaryLabel?: string
  actionBusy?: boolean; disabled?: boolean; onAction?: () => void; onSecondary?: () => void; control?: ReactNode
}) {
  return <div className="dsh_ref_check"><span className={warning ? 'is_update' : neutral ? 'is_neutral' : 'is_error'} aria-hidden="true">{warning ? '!' : neutral ? '•' : '×'}</span><div className="dsh_ref_check_body"><strong>{label}</strong><small className={warning ? 'is_update' : neutral ? undefined : 'is_warning'}>{detail}</small>{(control || onAction || onSecondary) && <div className="dsh_ref_check_actions">{control}{onAction && actionLabel && <Button type="button" aria-busy={actionBusy} disabled={disabled} onClick={onAction}>{actionBusy ? `${actionLabel}…` : actionLabel}</Button>}{onSecondary && secondaryLabel && <Button type="button" disabled={disabled} onClick={onSecondary}>{secondaryLabel}</Button>}</div>}</div></div>
}
