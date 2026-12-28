/** The one "Advanced" section, and the choices whose control is gone. */
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_PICKER_LIMIT, LOCAL_AGENT_LABEL, defaultPickerSettings, defaultSettingsRecord, pickerSourceSchema, type LocalAgent, type PickerSettings, type PickerSource, type PickerSourceSettings, type SettingsRecord } from '../wire.ts'
import type { SettingsSnapshot } from './components.tsx'
import { KUBAI_COLOR_PRESETS } from './provider-icons.tsx'
import { DshMenuSelect, DshSwitch, PROVIDER_LABEL, SettingRow, TextField, type T } from './settings-controls.tsx'

/**
 * The same settings with every choice that no longer has a control back at its default.
 * @returns undefined when there is none, so nothing needs to be offered.
 */
export function withoutRetiredChoices(settings: SettingsRecord): SettingsRecord | undefined {
  const defaults = defaultSettingsRecord()
  const picker = settings.picker
  const plain = defaultPickerSettings()
  let changed = settings.detailConcurrency !== defaults.detailConcurrency || settings.autoSyncMinutes !== defaults.autoSyncMinutes || settings.inputRenderMode !== defaults.inputRenderMode
  const group = <V extends PickerSourceSettings>(value: V): V => {
    if (value.limit === DEFAULT_PICKER_LIMIT && value.maxCandidates === 50 && value.sort === 'updated') return value
    changed = true
    return { ...value, limit: DEFAULT_PICKER_LIMIT, maxCandidates: 50, sort: 'updated' }
  }
  let next = picker
  if (picker) {
    changed ||= picker.agents.showImport !== plain.agents.showImport || picker.plugins.onlyLive !== plain.plugins.onlyLive || picker.plugins.showDeepSeek !== plain.plugins.showDeepSeek
    next = {
      ...picker,
      ...Object.fromEntries(pickerSourceSchema.options.map(id => [id, group(picker[id])])),
      groups: Object.fromEntries(Object.entries(picker.groups).map(([id, value]) => [id, group(value)])),
    }
    next.agents = { ...next.agents, showImport: plain.agents.showImport }
    next.plugins = { ...next.plugins, onlyLive: plain.plugins.onlyLive, showDeepSeek: plain.plugins.showDeepSeek }
  }
  if (!changed) return undefined
  return { ...settings, detailConcurrency: defaults.detailConcurrency, autoSyncMinutes: defaults.autoSyncMinutes, inputRenderMode: defaults.inputRenderMode, ...(next ? { picker: next } : {}) }
}

/** Words from a comma-separated field, without the characters that end an `@word:`. */
const words = (value: string) => value.split(',').map(word => word.replace(/[@:\s/]/gu, '')).filter(Boolean)

export interface AdvancedSettingsProps {
  state: SettingsSnapshot
  picker: PickerSettings
  groups: ReadonlyArray<{ id: string; label: string; builtin?: PickerSource; shortcut: string }>
  /** Agents the page lists; the others have nothing to search. */
  agents: readonly LocalAgent[]
  sourceOn(id: string): boolean
  save(value: SettingsRecord): Promise<boolean | void>
  patchGroup(id: string, patch: Partial<PickerSourceSettings>): void
  refresh(): Promise<void>
  pickDownloadDirectory?(): Promise<string | null>
  openDownloadDirectory?(): Promise<void>
  t: T
}

export function AdvancedSettings({ state, picker, groups, agents, sourceOn, save, patchGroup, refresh, pickDownloadDirectory, openDownloadDirectory, t }: AdvancedSettingsProps) {
  const { settings } = state
  const savePicker = (next: Partial<PickerSettings>) => { void save({ ...settings, picker: { ...picker, ...next } }) }
  const saveAgents = (next: Partial<PickerSettings['agents']>) => { savePicker({ agents: { ...picker.agents, ...next } }) }
  const importReady = state.chatImport?.state === 'ready' && sourceOn('agents')
  const restored = withoutRetiredChoices(settings)
  const saveHistoryDays = (text: string): boolean | void => {
    const days = text.trim() === '' ? null : Number(text)
    if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 36500)) return false
    if (days !== null && (settings.syncHistoryDays === null || days < settings.syncHistoryDays) && !window.confirm(t('page.historyShorter', { days }))) return false
    void save({ ...settings, syncHistoryDays: days })
  }
  return <>
    <ShortcutRow picker={picker} groups={groups} agents={agents} state={state} sourceOn={sourceOn} patchGroup={patchGroup} t={t} />
    <SettingRow label={t('settings.iconColor')}><IconColors picker={picker} onChange={savePicker} t={t} /></SettingRow>
    <Toggle label={t('page.expandAll')} checked={picker.displayMode === 'native-scroll'} onChange={on => { savePicker({ displayMode: on ? 'native-scroll' : 'collapse' }) }} />
    {importReady && <Toggle label={t('page.confirmImport')} checked={!picker.agents.skipConfirmation} onChange={on => { saveAgents({ skipConfirmation: !on }) }} />}
    {importReady && <Toggle label={t('page.summary')} checked={picker.agents.showSummary} onChange={showSummary => { saveAgents({ showSummary }) }} />}
    {sourceOn('conversations') && <>
      <Toggle label={t('page.thinking')} checked={settings.includeThinking} onChange={includeThinking => { void save({ ...settings, includeThinking }) }} />
      <SettingRow label={t('page.historyDays')}><TextField type="number" min={1} max={36500} inputMode="numeric" label={t('page.historyDays')} value={settings.syncHistoryDays === null ? '' : String(settings.syncHistoryDays)} placeholder={t('page.noLimit')} onCommit={saveHistoryDays} /></SettingRow>
      <SettingRow label={t('settings.opencli')}><TextField label={t('settings.opencli')} value={settings.opencliPath === 'opencli' ? '' : settings.opencliPath} placeholder={t('page.builtIn')} onCommit={path => { void save({ ...settings, opencliPath: path.trim() || 'opencli' }).then(refresh) }} /></SettingRow>
    </>}
    {sourceOn('drives') && <DownloadDirectory state={state} save={save} pickDownloadDirectory={pickDownloadDirectory} openDownloadDirectory={openDownloadDirectory} t={t} />}
    {restored && <SettingRow label={t('page.retired')}><Button type="button" onClick={() => { void save(restored) }}>{t('page.restore')}</Button></SettingRow>}
  </>
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange(value: boolean): void }): ReactNode {
  return <SettingRow label={label}><DshSwitch checked={checked} label={label} onChange={onChange} /></SettingRow>
}

/** `@word:` for one source at a time: a whole group, or one platform, Agent or drive in it. */
function ShortcutRow({ picker, groups, agents, state, sourceOn, patchGroup, t }: Pick<AdvancedSettingsProps, 'picker' | 'groups' | 'agents' | 'state' | 'sourceOn' | 'patchGroup' | 't'>) {
  const [chosen, setChosen] = useState('files')
  const aliases = (group: PickerSource) => picker[group].sourceAliases ?? {}
  /** Keys worth listing, plus any that already have words of their own. */
  const keys = (group: PickerSource, shown: readonly string[]) => sourceOn(group) ? [...new Set([...shown, ...Object.keys(aliases(group)).filter(key => aliases(group)[key]!.length)])] : []
  const targets = [
    ...groups.map(group => ({ value: group.id, label: group.label, current: group.shortcut, placeholder: group.builtin ? defaultPickerSettings()[group.builtin].aliases?.[0] ?? group.id : group.id, save: (text: string) => { patchGroup(group.id, { shortcut: words(text).join(',') }) } })),
    ...([
      ['conversations', state.settings.enabledProviders, (key: string) => PROVIDER_LABEL[key as keyof typeof PROVIDER_LABEL] ?? key],
      ['agents', agents, (key: string) => LOCAL_AGENT_LABEL[key as LocalAgent] ?? key],
      ['drives', (state.openListMounts ?? []).map(mount => mount.name), (key: string) => key],
    ] as const).flatMap(([group, shown, name]) => keys(group, shown).map(key => ({
      value: `${group}/${key}`, label: name(key), current: aliases(group)[key]?.join(',') ?? '', placeholder: key,
      save: (text: string) => { patchGroup(group, { sourceAliases: { ...aliases(group), [key]: words(text) } }) },
    }))),
  ]
  const target = targets.find(item => item.value === chosen) ?? targets[0]
  if (!target) return null
  return <SettingRow label={t('settings.shortcut')}>
    <DshMenuSelect ariaLabel={t('settings.shortcut')} value={target.value} options={targets} onChange={setChosen} />
    <TextField key={target.value} label={`${t('settings.shortcut')} · ${target.label}`} maxLength={32} value={target.current} placeholder={target.placeholder} onCommit={target.save} />
  </SettingRow>
}

/** One colour means the plain line icons; any other choice also switches to the coloured set. */
function IconColors({ picker, onChange, t }: { picker: PickerSettings; onChange(next: Partial<PickerSettings>): void; t: T }) {
  const mono = picker.iconStyle === 'minimal'
  const color = picker.iconColor.toLowerCase()
  const custom = picker.iconCustomColor?.toLowerCase()
  const customSelected = !mono && custom === color && !(KUBAI_COLOR_PRESETS as readonly string[]).includes(color)
  const swatch = (label: string, checked: boolean, className: string, next: Partial<PickerSettings>, background?: string) =>
    <button key={label} type="button" role="radio" aria-checked={checked} aria-label={label} title={label} className={`dsh_ref_icon_color ${className}`} style={background ? { background } : undefined} onClick={() => { onChange(next) }} />
  return <div className="dsh_ref_icon_colors" role="radiogroup" aria-label={t('settings.iconColor')}>
    {swatch(t('page.iconMono'), mono, 'dsh_ref_icon_color_mono', { iconStyle: 'minimal' })}
    {swatch(t('settings.iconColorMulti'), !mono && color === 'multi', 'dsh_ref_icon_color_multi', { iconStyle: 'vivid', iconColor: 'multi' })}
    {KUBAI_COLOR_PRESETS.map(preset => swatch(preset, !mono && color === preset, '', { iconStyle: 'vivid', iconColor: preset }, preset))}
    <span className="dsh_ref_icon_color dsh_ref_icon_color_custom" data-defined={custom !== undefined || undefined} role="radio" aria-checked={customSelected} title={t('settings.iconColorCustom')} style={custom !== undefined ? { background: custom } : undefined}>
      {custom === undefined && <span aria-hidden="true">+</span>}
      {/* A defined custom colour is selected by the first click; the next one opens the native picker to change it. */}
      <input type="color" value={custom ?? '#4176e6'} aria-label={t('settings.iconColorCustom')} onClick={event => { if (custom !== undefined && !customSelected) { event.preventDefault(); onChange({ iconStyle: 'vivid', iconColor: custom }) } }} onChange={event => { const hex = event.currentTarget.value.toLowerCase(); onChange({ iconStyle: 'vivid', iconColor: hex, iconCustomColor: hex }) }} />
    </span>
  </div>
}

export function DownloadDirectory({ state, save, pickDownloadDirectory, openDownloadDirectory, t }: Pick<AdvancedSettingsProps, 'state' | 'save' | 'pickDownloadDirectory' | 'openDownloadDirectory' | 't'>) {
  const configuredDownloadDirectory = state.settings.cloudDriveDownloadDirectory ?? ''
  const [downloadDirectory, setDownloadDirectory] = useState(configuredDownloadDirectory)
  const [downloadDirectoryBusy, setDownloadDirectoryBusy] = useState(false)
  const downloadSaveChain = useRef<Promise<void>>(Promise.resolve())
  const downloadSaveGeneration = useRef(0)
  const activeDownloadSaves = useRef(0)
  const downloadPickerActive = useRef(false)
  const persistedDownloadDirectory = useRef(configuredDownloadDirectory)
  const requestedDownloadDirectory = useRef(configuredDownloadDirectory)
  useEffect(() => {
    persistedDownloadDirectory.current = configuredDownloadDirectory
    if (activeDownloadSaves.current === 0 && !downloadPickerActive.current) {
      requestedDownloadDirectory.current = configuredDownloadDirectory
      setDownloadDirectory(configuredDownloadDirectory)
    }
  }, [configuredDownloadDirectory])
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
  return <SettingRow label={t('cloud.downloadDirectory')}>
    <div className="dsh_ref_cloud_download"><Input aria-label={t('cloud.downloadDirectory')} value={downloadDirectory} placeholder={state.storage?.systemTempDirectory ?? t('cloud.downloadDirectoryPlaceholder')} disabled={downloadDirectoryBusy} onChange={event => { setDownloadDirectory(event.target.value) }} onBlur={commitDownloadDirectory} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commitDownloadDirectory() } }} />
      <Button type="button" disabled={downloadDirectoryBusy} onClick={() => { void chooseDownloadDirectory() }}>{t('cloud.chooseDirectory')}</Button><Button type="button" disabled={downloadDirectoryBusy} onClick={() => { void openDownloadDirectory?.() }}>{t('cloud.openDirectory')}</Button>{configuredDownloadDirectory && <Button type="button" disabled={downloadDirectoryBusy} onClick={() => { setDownloadDirectory(''); void saveDownloadDirectory('') }}>{t('cloud.resetDownloadDirectory')}</Button>}</div>
  </SettingRow>
}
