// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ConversationSettings, ManageConversations, PAGE_SIZE, type BrowseState, type SettingsSnapshot } from '../src/client/components.tsx'
import type { Health, ManagedConversation } from '../src/client/remote.ts'
import type { ChatImportCompatibility } from '../src/chat-import-compatibility.ts'
import { en } from '../src/client/locale.ts'
import { pickDirectoryWithError } from '../src/client/directory-picker.ts'
import { ALL_LOCAL_AGENTS, DRIVE_STORE_UNREADABLE, defaultPickerSettings, type ChatProvider, type LocalAgent, type SettingsRecord } from '../src/wire.ts'

// React only flushes effects synchronously inside act() when it is told it is
// in a test environment; without this every act() call warns and defers.
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const settings = { opencliPath: 'opencli', profile: '', detailConcurrency: 8, autoSync: false, syncOnStartup: false, autoSyncMinutes: 60, historyMode: 'metadata-only' as const, syncHistoryDays: null, enabledProviders: ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi'] as Array<'chatgpt' | 'claude' | 'gemini' | 'deepseek' | 'grok' | 'kimi'>, enabledAgents: [...ALL_LOCAL_AGENTS], includeThinking: false, inputRenderMode: 'pill' as const, cloudDriveDownloadDirectory: '' }
const t = ((key: keyof typeof en, values?: Record<string, string | number>) => Object.entries(values ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), en[key])) as never

function conversation(overrides: Partial<ManagedConversation> = {}): ManagedConversation {
  return {
    uriId: 'a', provider: 'chatgpt', title: 'Cache design notes', url: 'https://example.test/c/1',
    updatedAt: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
    turnCount: 24, partial: false, syncedAt: new Date().toISOString(), remoteMissing: false, ...overrides,
  }
}

function snapshot(browse: BrowseState): SettingsSnapshot { return { settings, browse } }

const healthyHealth: Health = {
  version: '1.8.6', daemon: 'Daemon: running', pluginInstalled: true, updateAvailable: false, daemonRunning: true,
  extensionConnected: true, extensionState: 'connected', extensionVersion: '1.0.24', opencliCompatible: true,
  daemonVersion: '1.8.6', daemonStale: false, connectivityOk: true, connectivityChecked: true,
  pluginVersion: '0.2.1', adapterCommandsReady: true, adapterCompatible: true,
}

const importReady: ChatImportCompatibility = { state: 'ready', version: '0.27.3', missing: [], canUpgrade: false }

let root: Root | undefined
let host: HTMLElement | undefined
function render(node: Parameters<Root['render']>[0]): HTMLElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => { root!.render(node) })
  return host
}
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}
afterEach(() => {
  act(() => { root?.unmount() })
  host?.remove()
  root = undefined; host = undefined
  vi.restoreAllMocks()
})

type SettingsActions = {
  save?: (value: SettingsRecord) => Promise<boolean | void>
  setupAll?: (opened: boolean) => Promise<void>; discoverOpenCli?: () => Promise<void>; installOpenCli?: () => Promise<void>
  useProfile?: (profile: string) => Promise<void>; install?: () => Promise<void>; refresh?: () => Promise<void>
  checkUpdate?: () => Promise<void>; installUpdate?: () => Promise<void>
  quickRefreshOnOpen?: () => Promise<void>
  sync?: (providers: ChatProvider[], mode: 'incremental' | 'full') => Promise<void>
  tokenConnect?: (provider: 'deepseek' | 'kimi' | 'qwen' | 'qianwen' | 'doubao', disconnect: boolean) => Promise<void>
  clearProvider?: (provider: ChatProvider) => Promise<void>
  browse?: () => Promise<void>
  upgradeChatImport?: () => Promise<void>
  openGuide?: () => void
  pickCloudDriveDownloadDirectory?: () => Promise<string | null>
  pickAgentDirectory?: (agent: LocalAgent) => Promise<void>
  openCloudDriveDownloadDirectory?: () => Promise<void>
  setGroupPlugin?: (group: string, enabled: boolean) => Promise<boolean>
}
function settingsElement(current: SettingsSnapshot, actions: SettingsActions = {}) {
  const noop = async () => {}
  const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
  return <ConversationSettings close={() => {}} useWorkspaces={(() => []) as never}
    useScope={useScope} save={actions.save ?? noop} sync={actions.sync ?? noop} tokenConnect={actions.tokenConnect} upgradeChatImport={actions.upgradeChatImport} openGuide={actions.openGuide} cancel={noop} refresh={actions.refresh ?? noop} quickRefreshOnOpen={actions.quickRefreshOnOpen ?? noop}
    setupAll={actions.setupAll ?? noop} discoverOpenCli={actions.discoverOpenCli ?? noop} installOpenCli={actions.installOpenCli ?? noop}
    useProfile={actions.useProfile ?? noop} install={actions.install ?? noop} restartDaemon={noop} checkUpdate={actions.checkUpdate ?? noop} installUpdate={actions.installUpdate ?? noop} browse={actions.browse ?? noop} deleteConversation={noop}
    clearProvider={actions.clearProvider ?? noop} refreshStats={noop} pickCloudDriveDownloadDirectory={actions.pickCloudDriveDownloadDirectory}
    pickAgentDirectory={actions.pickAgentDirectory} openCloudDriveDownloadDirectory={actions.openCloudDriveDownloadDirectory} setGroupPlugin={actions.setGroupPlugin} t={t} />
}
function renderSettings(current: SettingsSnapshot, actions: SettingsActions = {}): HTMLElement {
  return render(settingsElement(current, actions))
}
function rerenderSettings(current: SettingsSnapshot, actions: SettingsActions = {}): HTMLElement {
  act(() => { root!.render(settingsElement(current, actions)) })
  return host!
}

const row = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`[data-picker-id="${id}"]`)!
/** Open one source, or the Advanced section, and return what it shows. */
function openSource(el: HTMLElement, id: string): HTMLElement {
  act(() => { row(el, id).querySelector<HTMLButtonElement>('.dsh_ref_at_open')!.click() })
  return row(el, id).querySelector<HTMLElement>('.dsh_ref_at_details')!
}
function openAdvanced(el: HTMLElement): HTMLElement {
  act(() => { el.querySelector<HTMLButtonElement>('[aria-controls="dsh-ref-advanced"]')!.click() })
  return el.querySelector<HTMLElement>('.dsh_ref_advanced')!
}
const renderAdvanced = (current: SettingsSnapshot, actions: SettingsActions = {}) => openAdvanced(renderSettings(current, actions))
const buttonNamed = (el: ParentNode, name: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find(item => item.textContent === name)
const labelled = (el: ParentNode, name: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const menuIds = (el: ParentNode) => Array.from(el.querySelectorAll<HTMLElement>('[data-picker-id]')).map(item => item.dataset.pickerId)
const toggleNamed = (el: ParentNode, name: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button[role="switch"]')).find(item => item.getAttribute('aria-label') === name) ?? null
async function choose(trigger: HTMLElement, name: string): Promise<void> {
  await act(async () => { trigger.click() })
  const item = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"], [role="option"]')).find(entry => entry.textContent === name)!
  await act(async () => { item.click() })
}
function type(input: HTMLInputElement, value: string): void {
  setNativeValue(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}

it('is the @ menu itself: groups in saved order with sample rows, the others below to add', () => {
  const picker = defaultPickerSettings()
  const current = { settings: { ...settings, picker, enabledProviders: [] as ChatProvider[], enabledAgents: ['codex'] as LocalAgent[] } }
  const el = renderSettings(current)
  expect(row(el, 'files').querySelectorAll('.dsh_ref_at_row:not(.is_more)')).toHaveLength(3)
  expect(row(el, 'files').textContent).toContain('Show 5 more')
  expect(row(el, 'agents').textContent).toContain('Codex')
  expect(row(el, 'conversations').querySelector('.dsh_ref_at_row')).toBeNull()
  expect(row(el, 'conversations').textContent).toContain('Connect a platform')

  picker.files.order = 80
  picker.files.limit = 4
  picker.agents.enabled = false
  rerenderSettings({ settings: { ...current.settings, enabledProviders: ['kimi'], picker: { ...picker } } })
  expect(row(el, 'conversations').textContent).toContain('Kimi')
  expect(row(el, 'files').textContent).toContain('tests/app.spec.ts')
  expect(menuIds(el)).toEqual(['sessions', 'conversations', 'drives', 'plugins', 'files', 'commands', 'skills'])
  expect(Array.from(el.querySelectorAll('[data-picker-add]')).map(item => item.getAttribute('data-picker-add'))).toEqual(['agents'])
})

const rowBox = (el: ParentNode) => el.querySelector<HTMLInputElement>('.dsh_ref_at_steps input')!

describe('cloud-drive download directory', () => {
  it('opens one source at a time and offers nothing to open where there are no options', () => {
    const el = renderSettings({ settings })
    expect(row(el, 'agents').querySelector('.dsh_ref_at_details')).toBeNull()
    openSource(el, 'agents')
    expect(row(el, 'agents').querySelector('.dsh_ref_at_details')).not.toBeNull()
    expect(row(el, 'drives').querySelector('.dsh_ref_at_details')).toBeNull()
    const openable = Array.from(el.querySelectorAll('.dsh_ref_at_open')).map(button => button.closest('[data-picker-id]')?.getAttribute('data-picker-id'))
    expect(openable).toEqual(['agents', 'conversations', 'drives'])
  })
  const directoryInput = (el: HTMLElement) => el.querySelector<HTMLInputElement>('input[aria-label="Cloud-drive download directory"]')!

  it('opens the active download directory', async () => {
    const open = vi.fn(async () => {})
    const el = renderAdvanced({ settings }, { openCloudDriveDownloadDirectory: open })
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Open directory')!.click() })
    expect(open).toHaveBeenCalledOnce()
  })

  it('distinguishes the system temporary directory from a custom directory', () => {
    const system = renderAdvanced({ settings, storage: { bytes: 0, conversations: 0, remoteMissing: 0, oldAccountConversations: 0, systemTempDirectory: 'C:\\Temp' } })
    expect(system.querySelector('.dsh_ref_cloud_download_state')).toBeNull()
    expect(directoryInput(system).placeholder).toBe('C:\\Temp')
    expect(directoryInput(system).value).toBe('')

    act(() => { root!.unmount() }); host!.remove()
    const custom = renderAdvanced({ settings: { ...settings, cloudDriveDownloadDirectory: 'D:\\Reference Downloads' } })
    expect(custom.querySelector('.dsh_ref_cloud_download_state')).toBeNull()
    expect(directoryInput(custom).value).toBe('D:\\Reference Downloads')
  })

  it('saves a manually entered host path verbatim on blur or Enter', async () => {
    const saved: SettingsRecord[] = []
    const el = renderAdvanced({ settings }, { save: async value => { saved.push(value) } })
    const input = directoryInput(el)

    await act(async () => { setNativeValue(input, '/var/tmp/Drive Cache '); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(saved.at(-1)?.cloudDriveDownloadDirectory).toBe('/var/tmp/Drive Cache ')

    await act(async () => { setNativeValue(input, '\\\\server\\share\\cache'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(saved.at(-1)?.cloudDriveDownloadDirectory).toBe('\\\\server\\share\\cache')
  })

  it('rolls manual, picker, and reset failures back to the configured directory', async () => {
    const stable = '/var/tmp/stable'
    let save = vi.fn(async (_value: SettingsRecord) => false)
    let el = renderAdvanced({ settings: { ...settings, cloudDriveDownloadDirectory: stable } }, { save })
    let input = directoryInput(el)

    await act(async () => { setNativeValue(input, '/var/tmp/rejected'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(input.value).toBe(stable)

    act(() => { root!.unmount() }); host!.remove()
    save = vi.fn(async (_value: SettingsRecord) => false)
    el = renderAdvanced({ settings: { ...settings, cloudDriveDownloadDirectory: stable } }, { save, pickCloudDriveDownloadDirectory: async () => '/var/tmp/picked' })
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!.click() })
    expect(directoryInput(el).value).toBe(stable)

    act(() => { root!.unmount() }); host!.remove()
    save = vi.fn(async (_value: SettingsRecord) => { throw new Error('save failed') })
    el = renderAdvanced({ settings: { ...settings, cloudDriveDownloadDirectory: stable } }, { save })
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Use system temporary directory')!.click() })
    expect(directoryInput(el).value).toBe(stable)
  })

  it('serializes rapid saves and rolls back to the last successful value', async () => {
    const first = deferred<boolean | void>()
    const second = deferred<boolean | void>()
    const save = vi.fn((_value: SettingsRecord) => save.mock.calls.length === 1 ? first.promise : second.promise)
    const el = renderAdvanced({ settings: { ...settings, cloudDriveDownloadDirectory: '/stable' } }, { save })
    const input = directoryInput(el)

    act(() => { setNativeValue(input, '/first'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    act(() => { setNativeValue(input, '/second'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    await act(async () => { await Promise.resolve() })
    expect(save).toHaveBeenCalledTimes(1)

    await act(async () => { first.resolve(true); await first.promise; await Promise.resolve() })
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1]?.[0].cloudDriveDownloadDirectory).toBe('/second')
    await act(async () => { second.resolve(false); await second.promise })
    expect(input.value).toBe('/first')
  })

  it('locks the draft through a deferred save and scope write-back', async () => {
    const pending = deferred<boolean | void>()
    const actions: SettingsActions = { save: () => pending.promise }
    const stable = { ...settings, cloudDriveDownloadDirectory: '/var/tmp/stable' }
    const el = renderAdvanced({ settings: stable }, actions)
    const input = directoryInput(el)

    act(() => { setNativeValue(input, '/var/tmp/pending path'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    await act(async () => { await Promise.resolve() })
    const [choose, reset] = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button'))
    expect(input.disabled).toBe(true)
    expect(choose?.disabled).toBe(true)
    expect(reset?.disabled).toBe(true)

    rerenderSettings({ settings: { ...stable, cloudDriveDownloadDirectory: '/var/tmp/pending path' } }, actions)
    expect(input.value).toBe('/var/tmp/pending path')
    expect(input.disabled).toBe(true)

    await act(async () => { pending.resolve(true); await pending.promise; await Promise.resolve() })
    expect(input.disabled).toBe(false)
    act(() => { setNativeValue(input, '/var/tmp/next path'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { await Promise.resolve() })
    expect(input.value).toBe('/var/tmp/next path')
  })

  it('resets a custom directory to the system temporary directory', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const el = renderAdvanced({ settings: { ...settings, cloudDriveDownloadDirectory: '/var/tmp/references' } }, { save })
    const reset = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Use system temporary directory')!

    await act(async () => { reset.click() })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ cloudDriveDownloadDirectory: '' }))
  })

  it('saves the directory selected by the host picker', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const pickCloudDriveDownloadDirectory = vi.fn(async () => 'C:\\Users\\alice\\Downloads')
    const el = renderAdvanced({ settings }, { save, pickCloudDriveDownloadDirectory })
    const choose = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!

    await act(async () => { choose.click() })
    expect(pickCloudDriveDownloadDirectory).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ cloudDriveDownloadDirectory: 'C:\\Users\\alice\\Downloads' }))
  })

  it('does not save when the host picker is cancelled', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const el = renderAdvanced({ settings }, { save, pickCloudDriveDownloadDirectory: async () => null })
    const choose = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!

    await act(async () => { choose.click() })
    expect(save).not.toHaveBeenCalled()
  })

  it('disables the chooser while the host picker is active', async () => {
    const selected = deferred<string | null>()
    const el = renderAdvanced({ settings }, { pickCloudDriveDownloadDirectory: () => selected.promise })
    const choose = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!

    act(() => { choose.click() })
    expect(choose.disabled).toBe(true)
    await act(async () => { selected.resolve(null); await selected.promise })
    expect(choose.disabled).toBe(false)
  })

  it('reports host-picker failures and keeps the manual input usable', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const failure = new Error('Native directory picker unavailable')
    const reportError = vi.fn()
    const el = renderAdvanced({ settings }, {
      save,
      pickCloudDriveDownloadDirectory: () => pickDirectoryWithError({ pickDirectory: async () => { throw failure } }, reportError),
    })
    const choose = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!

    await act(async () => { choose.click() })
    expect(reportError).toHaveBeenCalledWith(failure)
    const input = directoryInput(el)
    expect(input.disabled).toBe(false)
    await act(async () => { setNativeValue(input, '/tmp/manual'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await Promise.resolve() })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ cloudDriveDownloadDirectory: '/tmp/manual' }))
  })
})

describe('settings update bar', () => {
  const currentUpdate = { currentVersion: '0.2.1', latestVersion: '0.2.1', updateAvailable: false, checkedAt: Date.now() }

  it('shows the update bar above the settings only when there is an update', () => {
    expect(renderSettings({ settings, update: currentUpdate }).querySelector('.dsh_ref_update_bar')).toBeNull()
    act(() => { root!.unmount() }); host!.remove()
    const el = renderSettings({ settings, update: { ...currentUpdate, latestVersion: '0.2.2', updateAvailable: true } })
    const header = el.querySelector('.dsh_ref_header')!
    const update = el.querySelector('.dsh_ref_update_bar')!
    const workspace = el.querySelector('.dsh_ref_workspace')!

    expect(header.compareDocumentPosition(update) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(update.compareDocumentPosition(workspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps an opened source while the advanced settings open and close', () => {
    const el = renderSettings({ settings })
    expect(el.querySelector('.dsh_ref_advanced')).toBeNull()
    openSource(el, 'agents')
    expect(openAdvanced(el)).not.toBeNull()
    expect(openAdvanced(el)).toBeNull()
    expect(row(el, 'agents').querySelector('.dsh_ref_at_details')).not.toBeNull()
  })

  it('shows the logo and name at the top of the settings', () => {
    const header = renderSettings({ settings }).querySelector('.dsh_ref_header')!
    expect(header.firstElementChild?.querySelector('img')).toBeTruthy()
    expect(header.querySelector('h2')?.textContent).toBe('Reference Anything')
  })

  it('switches Kubai Icons without losing the selected color', async () => {
    const save = vi.fn(async () => {})
    const picker = { ...defaultPickerSettings(), iconStyle: 'vivid' as const, iconColor: '#4176e6' }
    const el = renderSettings({ settings: { ...settings, picker } }, { save })
    expect(el.querySelector('.dsh_ref_icon_colors')).toBeTruthy()
    await act(async () => { labelled(el, 'Simple').click() })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ picker: expect.objectContaining({ iconStyle: 'minimal', iconColor: '#4176e6' }) }))
  })

  it('draws each icon style in its own look and moves between them with the arrow keys', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const el = renderSettings({ settings: { ...settings, picker: defaultPickerSettings() } }, { save })
    expect(labelled(el, 'Simple').querySelector('.kubai-icon,.dsh_ref_lucide_alt')).toBeNull()
    expect(labelled(el, 'Kubai Icons').querySelectorAll('svg.kubai-icon')).toHaveLength(2)
    await act(async () => { labelled(el, 'Simple').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(document.activeElement).toBe(labelled(el, 'Kubai Icons'))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ picker: expect.objectContaining({ iconStyle: 'vivid' }) }))
  })

  it('keeps the version, the update check, the guide and the repository link below the settings', async () => {
    const checkUpdate = vi.fn(async () => {})
    const openGuide = vi.fn()
    const el = renderSettings({ settings, update: currentUpdate }, { checkUpdate, openGuide })
    const footer = el.querySelector('.dsh_ref_footer')!
    expect(footer.textContent).toContain('v0.2.1')
    expect(footer.querySelector('a')).toMatchObject({ href: 'https://github.com/Chael-Chael/dsh-reference-anything', target: '_blank' })
    await act(async () => { buttonNamed(footer, 'Check for updates')!.click() })
    expect(checkUpdate).toHaveBeenCalledOnce()
    await choose(buttonNamed(footer, 'Help')!, 'Show the guide again')
    expect(openGuide).toHaveBeenCalledOnce()
  })

  it('installs an available version only after confirmation', async () => {
    const installUpdate = vi.fn(async () => {})
    const update = { ...currentUpdate, latestVersion: '0.2.2', updateAvailable: true }
    const el = renderSettings({ settings, update }, { installUpdate })
    const button = Array.from(el.querySelectorAll('.dsh_ref_update_actions button')).find(item => item.textContent === 'Update to v0.2.2') as HTMLButtonElement
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)

    await act(async () => { button.click() })
    expect(installUpdate).not.toHaveBeenCalled()
    await act(async () => { button.click() })
    expect(installUpdate).toHaveBeenCalledOnce()
    expect(confirmation).toHaveBeenCalledTimes(2)
  })

  it('shows release notes below an available update on request', async () => {
    const update = { ...currentUpdate, latestVersion: '0.2.2', updateAvailable: true, releaseNotes: '## New\n\n- **Faster** sync with [details](https://example.com/details)', releaseUrl: 'https://example.com/v0.2.2' }
    const el = renderSettings({ settings, update })

    expect(el.querySelector('.dsh_ref_update_notes')).toBeNull()
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_update_actions button')).find(button => button.textContent === 'View release notes')!.click() })
    expect(el.querySelector('.dsh_ref_update_notes')?.textContent).toContain('Faster sync')
    expect(el.querySelector('.dsh_ref_update_markdown h2')?.textContent).toBe('New')
    expect(el.querySelector('.dsh_ref_update_markdown strong')?.textContent).toBe('Faster')
    expect(el.querySelector<HTMLAnchorElement>('.dsh_ref_update_markdown a')?.target).toBe('_blank')
    expect(el.querySelector<HTMLAnchorElement>('.dsh_ref_update_notes > a')?.href).toBe('https://example.com/v0.2.2')
  })

  it('shows the installed version release notes when up to date', async () => {
    const el = renderSettings({ settings, update: { ...currentUpdate, releaseNotes: 'Current release notes' } })

    await choose(buttonNamed(el.querySelector('.dsh_ref_footer')!, 'Help')!, 'View release notes')
    expect(el.querySelector('.dsh_ref_update_notes')?.textContent).toContain('Current release notes')
  })
})

describe('local agents', () => {
  const found = [
    { agent: 'claude-code' as const, conversations: 1207, detected: true, paths: ['/home/me/.claude/projects'] },
    { agent: 'codex' as const, conversations: 0, detected: true },
    { agent: 'trae' as const, conversations: 3, detected: true, readable: false },
    { agent: 'cursor' as const, conversations: 0, detected: false },
  ]
  it('lists only the Agents found here, with their counts, and switches one off', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const details = openSource(renderSettings({ settings, agentStats: found }, { save }), 'agents')
    const listed = Array.from(details.querySelectorAll<HTMLElement>('[data-local-agent]'))
    expect(listed.map(item => item.dataset.localAgent)).toEqual(['claude-code', 'codex', 'trae'])
    for (const item of listed) expect(item.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
    const caption = () => details.querySelector('.dsh_ref_agents_foot small')!.textContent
    expect(caption()).toBe(`Lit ones appear in the menu. Chats: ${(1210).toLocaleString()}`)
    act(() => { listed[0]!.focus() })
    expect(caption()).toBe(`Claude Code · Chats: ${(1207).toLocaleString()}`)
    expect(listed[0]!.title).toContain('/home/me/.claude/projects')
    expect(listed[2]!.title).toContain('Import only')
    await act(async () => { toggleNamed(details, 'Codex')!.click() })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ enabledAgents: settings.enabledAgents.filter(agent => agent !== 'codex') }))
  })
  it('keeps an Agent that is off in the list without a count, and one with its own folder', () => {
    const agentStats = [{ agent: 'codex' as const, conversations: 0, detected: true }]
    const el = renderSettings({ settings: { ...settings, enabledAgents: ['claude-code'], agentDirectories: { cursor: '/work/cursor' } }, agentStats })
    const details = openSource(el, 'agents')
    expect(Array.from(details.querySelectorAll<HTMLElement>('[data-local-agent]')).map(item => item.dataset.localAgent)).toEqual(['codex', 'cursor'])
    expect(toggleNamed(details, 'Codex')!.getAttribute('aria-checked')).toBe('false')
    expect(toggleNamed(details, 'Codex')!.title).toBe('Codex')
  })
  it('names an Agent that could not be scanned without waiting for the pointer', () => {
    const details = openSource(renderSettings({ settings, agentStats: [...found, { agent: 'kimi' as const, conversations: 0, detected: true, error: 'cannot open database' }] }), 'agents')
    expect(details.querySelector('.dsh_ref_agents_foot .dsh_ref_line_error')?.textContent).toBe(`Kimi · ${en['settings.agentScanFailed']}`)
    expect(toggleNamed(details, 'Kimi')!.title).toContain('cannot open database')
  })
  it('adds an Agent from another folder', async () => {
    const pick = vi.fn(async (_agent: LocalAgent) => {})
    const details = openSource(renderSettings({ settings, agentStats: found }, { pickAgentDirectory: pick }), 'agents')
    await choose(buttonNamed(details, 'Add from another folder…')!, 'Cursor')
    expect(pick).toHaveBeenCalledWith('cursor')
  })
  it('mentions Chat Import only while it needs something', async () => {
    const upgrade = vi.fn(async () => {})
    const ready = openSource(renderSettings({ settings, agentStats: found, chatImport: importReady }), 'agents')
    expect(ready.textContent).not.toContain('dsh-chat-import')
    act(() => { root!.unmount() }); host!.remove()
    const missing = openSource(renderSettings({ settings, agentStats: found, chatImport: { ...importReady, state: 'unavailable', canUpgrade: true, version: '' } }, { upgradeChatImport: upgrade }), 'agents')
    await act(async () => { buttonNamed(missing, 'Install dsh-chat-import')!.click() })
    expect(upgrade).toHaveBeenCalledOnce()
  })
})

describe('web platforms', () => {
  const stats = [{ provider: 'claude' as const, conversations: 12, lastSyncedAt: '2026-01-01T00:00:00Z', status: 'ready' as const }]
  const some: SettingsRecord = { ...settings, enabledProviders: ['chatgpt'], tokenAccounts: { kimi: 'account' } }
  const platforms = (details: HTMLElement) => Array.from(details.querySelectorAll<HTMLElement>('[data-platform]')).map(item => item.dataset.platform)

  it('lists the platforms in use and offers the others to connect', async () => {
    const calls: unknown[] = []
    const actions: SettingsActions = {
      save: async value => { calls.push(['save', value.enabledProviders]) },
      sync: async (providers, mode) => { calls.push(['sync', providers, mode]) },
      tokenConnect: async (provider, disconnect) => { calls.push(['token', provider, disconnect]) },
    }
    const details = openSource(renderSettings({ settings: some, stats }, actions), 'conversations')
    expect(platforms(details)).toEqual(['chatgpt', 'claude', 'kimi'])
    await choose(buttonNamed(details, 'Connect a platform…')!, 'DeepSeek')
    expect(calls).toEqual([['token', 'deepseek', false]])
    calls.length = 0
    await choose(buttonNamed(details, 'Connect a platform…')!, 'Gemini')
    expect(calls).toEqual([['save', ['chatgpt', 'gemini']], ['sync', ['gemini'], 'incremental']])
  })
  it('asks before clearing or fully resyncing a platform', async () => {
    const calls: unknown[] = []
    const details = openSource(renderSettings({ settings: { ...some, enabledProviders: ['chatgpt', 'claude'] }, stats }, { sync: async (providers, mode) => { calls.push([providers, mode]) }, clearProvider: async provider => { calls.push(provider) } }), 'conversations')
    const more = () => details.querySelector<HTMLButtonElement>('[data-platform="claude"] button[aria-label="More actions for Claude"]')!
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await choose(more(), en['provider.fullResync']); await choose(more(), en['storage.clearProvider'])
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(calls).toEqual([])
    confirm.mockReturnValue(true)
    await choose(more(), en['provider.fullResync']); await choose(more(), en['storage.clearProvider'])
    expect(calls).toEqual([[['claude'], 'full'], 'claude'])
  })
  it('has one switch for updating the chat list by itself', async () => {
    const saved: SettingsRecord[] = []
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ settings: some }, actions)
    const auto = () => toggleNamed(row(el, 'conversations'), 'Keep the chat list up to date')!
    openSource(el, 'conversations')
    await act(async () => { auto().click() })
    expect(saved[0]).toMatchObject({ autoSync: true, syncOnStartup: true })
    // Someone who had only "when DSH starts" is not shown as off.
    rerenderSettings({ settings: { ...some, syncOnStartup: true } }, actions)
    expect(auto().getAttribute('aria-checked')).toBe('true')
    await act(async () => { auto().click() })
    expect(saved[1]).toMatchObject({ autoSync: false, syncOnStartup: false })
  })
  it('deletes stored chat text only after a confirmation that says so', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const details = openSource(renderSettings({ settings: { ...some, historyMode: 'offline-mirror' } }, { save }), 'conversations')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const store = toggleNamed(details, en['page.storeText'])!
    await act(async () => { store.click() })
    expect(confirm.mock.calls[0]?.[0]).toContain('deletes the web chat text')
    expect(save).not.toHaveBeenCalled()
    await act(async () => { store.click() })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ historyMode: 'metadata-only' }))
  })
  it('asks the Host for the synced chats only when they are opened', async () => {
    const browse = vi.fn(async () => {})
    const details = openSource(renderSettings({ settings: some, stats }, { browse }), 'conversations')
    expect(browse).not.toHaveBeenCalled()
    await act(async () => { buttonNamed(details, 'Manage synced chats')!.click() })
    expect(browse).toHaveBeenCalledOnce()
  })
})

describe('adapter viability repair', () => {
  it('says nothing about the connection while it works or is not needed', () => {
    const working = openSource(renderSettings({ settings, health: healthyHealth }), 'conversations')
    expect(working.querySelector('.dsh_ref_connection')).toBeNull()
    act(() => { root!.unmount() }); host!.remove()
    const broken = { ...healthyHealth, version: '', opencliCompatible: false }
    const tokenOnly = openSource(renderSettings({ settings: { ...settings, enabledProviders: ['kimi'], tokenAccounts: { kimi: 'account' } }, health: broken }), 'conversations')
    expect(tokenOnly.querySelector('.dsh_ref_connection')).toBeNull()
  })

  it('shows an import failure and offers a working repair action', async () => {
    const install = vi.fn(async () => {})
    const health: Health = {
      ...healthyHealth, adapterCommandsReady: false, adapterCompatible: false,
      pluginError: "⚠ Plugin dsh-chat-history/chatgpt.js: Cannot find package '@jackwener/opencli'",
    }
    const el = renderSettings({ settings, health }, { install })
    openSource(el, 'conversations')
    const adapterRow = Array.from(el.querySelectorAll('.dsh_ref_check')).find(row => row.textContent?.includes('Conversation adapter'))!
    const repair = Array.from(adapterRow.querySelectorAll('button')).find(button => button.textContent === 'Repair adapter') as HTMLButtonElement

    expect(adapterRow.textContent).toContain('The adapter is registered but failed to load')
    await act(async () => { repair.click() })
    expect(install).toHaveBeenCalledOnce()
  })
})

describe('manage synced conversations', () => {
  const noop = async () => {}

  it('lists a page with the updated date and flags rows the provider no longer lists', () => {
    const page = { items: [conversation(), conversation({ uriId: 'b', title: 'Old thread', remoteMissing: true, partial: true })], total: 2 }
    const el = render(<ManageConversations state={snapshot({ query: '', offset: 0, page })} syncing={false} browse={noop} deleteConversation={noop} t={t} />)
    expect(el.querySelectorAll('.dsh_ref_manage_row')).toHaveLength(2)
    expect(el.textContent).toContain('Cache design notes')
    expect(el.textContent).toContain('no longer listed')
    expect(el.textContent).not.toContain('partial')
    expect(el.textContent).not.toContain('24 turns')
    expect(el.querySelector('.dsh_ref_pagination span')?.textContent).toBe('1–2 of 2')
  })

  it('links each row to its original conversation in a new tab', () => {
    const page = { items: [conversation()], total: 1 }
    const el = render(<ManageConversations state={snapshot({ query: '', offset: 0, page })} syncing={false} browse={noop} deleteConversation={noop} t={t} />)
    const link = el.querySelector('.dsh_ref_manage_row_actions a') as HTMLAnchorElement

    expect(link.textContent).toBe('Open')
    expect(link.href).toBe('https://example.test/c/1')
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener noreferrer')
  })

  it('disables the open action when a legacy row has no URL', () => {
    const page = { items: [conversation({ url: '' })], total: 1 }
    const el = render(<ManageConversations state={snapshot({ query: '', offset: 0, page })} syncing={false} browse={noop} deleteConversation={noop} t={t} />)
    const link = el.querySelector('.dsh_ref_manage_row_actions a') as HTMLAnchorElement

    expect(link.hasAttribute('href')).toBe(false)
    expect(link.getAttribute('aria-disabled')).toBe('true')
  })

  it('refuses deletion while a sync could resurrect the row', () => {
    const page = { items: [conversation()], total: 1 }
    const el = render(<ManageConversations state={snapshot({ query: '', offset: 0, page })} syncing browse={noop} deleteConversation={noop} t={t} />)
    const button = el.querySelector('.dsh_ref_manage_row button') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.title).toBe('Cannot delete while a sync is running')
  })

  it('deletes only once the user confirms', () => {
    const deleted: string[] = []
    const remove = async (uriId: string) => { deleted.push(uriId) }
    const page = { items: [conversation()], total: 1 }
    const el = render(<ManageConversations state={snapshot({ query: '', offset: 0, page })} syncing={false} browse={noop} deleteConversation={remove} t={t} />)
    const button = el.querySelector('.dsh_ref_manage_row button') as HTMLButtonElement

    vi.spyOn(window, 'confirm').mockReturnValue(false)
    act(() => { button.click() })
    expect(deleted).toEqual([])

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    act(() => { button.click() })
    expect(deleted).toEqual(['a'])
  })

  it('bounds paging at both ends of the result set', () => {
    const requested: number[] = []
    const browse = async (_q: string, _p: undefined, offset: number) => { requested.push(offset) }
    const items = Array.from({ length: PAGE_SIZE }, (_, i) => conversation({ uriId: `c${String(i)}` }))
    const el = render(<ManageConversations state={snapshot({ query: '', offset: PAGE_SIZE, page: { items, total: 60 } })} syncing={false} browse={browse} deleteConversation={noop} t={t} />)
    const [previous, next] = Array.from(el.querySelectorAll('.dsh_ref_pagination button')) as HTMLButtonElement[]
    expect(previous!.disabled).toBe(false)
    expect(next!.disabled).toBe(false)
    act(() => { previous!.click() }); act(() => { next!.click() })
    expect(requested).toEqual([0, PAGE_SIZE * 2])
    expect(el.querySelector('.dsh_ref_pagination span')?.textContent).toBe('21–40 of 60')
  })

  it('says so when the mirror has nothing to show, distinctly from still loading', () => {
    const loading = render(<ManageConversations state={snapshot({ query: '', offset: 0 })} syncing={false} browse={noop} deleteConversation={noop} t={t} />)
    expect(loading.querySelector('.dsh_ref_manage_empty')?.textContent).toBe('Loading…')
    act(() => { root!.unmount() }); host!.remove()
    const empty = render(<ManageConversations state={snapshot({ query: 'zzz', offset: 0, page: { items: [], total: 0 } })} syncing={false} browse={noop} deleteConversation={noop} t={t} />)
    expect(empty.querySelector('.dsh_ref_manage_empty')?.textContent).toBe('No synced conversations match.')
  })

  it('offers one action for every conversation confirmed missing remotely', () => {
    const cleared: string[] = []
    const page = { items: [conversation({ remoteMissing: true })], total: 1 }
    const state = { ...snapshot({ query: '', offset: 0, page }), storage: { bytes: 100, conversations: 1, remoteMissing: 1, oldAccountConversations: 0 } }
    const el = render(<ManageConversations state={state} syncing={false} browse={noop} deleteConversation={noop} clearRemoteMissing={async () => { cleared.push('done') }} t={t} />)
    const button = Array.from(el.querySelectorAll('.dsh_ref_section_head button')).find(item => item.textContent === 'Delete cloud-missing conversations') as HTMLButtonElement
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    act(() => { button.click() })
    expect(cleared).toEqual(['done'])
  })

  it('offers a confirmed bulk action for conversations from old accounts', () => {
    const cleared: string[] = []
    const page = { items: [conversation()], total: 1 }
    const state = { ...snapshot({ query: '', offset: 0, page }), storage: { bytes: 100, conversations: 3, remoteMissing: 0, oldAccountConversations: 2 } }
    const el = render(<ManageConversations state={state} syncing={false} browse={noop} deleteConversation={noop} clearOldAccounts={async () => { cleared.push('done') }} t={t} />)
    const button = Array.from(el.querySelectorAll('.dsh_ref_section_head button')).find(item => item.textContent === 'Delete old-account chats') as HTMLButtonElement

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    act(() => { button.click() })
    expect(cleared).toEqual(['done'])
  })
})

describe('general settings editing', () => {
  const noop = async () => {}

  it.each([
    ['showSummary', 'Show "Generate handoff summary"', false],
    ['skipConfirmation', 'Confirm before importing', false],
  ] as const)('saves and restores the %s local-agent action switch', async (key, label, initialValue) => {
    const saved: SettingsRecord[] = []
    const initial = { ...settings, picker: defaultPickerSettings() }
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ settings: initial, chatImport: importReady }, actions)
    openAdvanced(el)
    const toggle = () => toggleNamed(el, label)!
    const checked = key === 'skipConfirmation' ? !initialValue : initialValue
    expect(toggle().getAttribute('aria-checked')).toBe(String(checked))
    await act(async () => { toggle().click() })
    expect(saved[0]?.picker).toEqual({ ...initial.picker, agents: { ...initial.picker.agents, [key]: !initialValue } })
    rerenderSettings({ settings: saved[0]!, chatImport: importReady }, actions)
    expect(toggle().getAttribute('aria-checked')).toBe(String(!checked))
  })
  it('leaves the import switches out while nothing can be imported', () => {
    const advanced = renderAdvanced({ settings, chatImport: { ...importReady, state: 'unavailable' } })
    expect(toggleNamed(advanced, 'Confirm before importing')).toBeNull()
  })

  it('takes a source out of the menu and puts it back in its place, with the focus following', async () => {
    const saved: SettingsRecord[] = []
    const initial = { ...settings, picker: defaultPickerSettings() }
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ settings: initial }, actions)
    const before = menuIds(el)
    await act(async () => { labelled(row(el, 'plugins'), `Remove ${en['source.plugins']} from the menu`).click() })
    expect(saved[0]?.picker).toEqual({ ...initial.picker, plugins: { ...initial.picker.plugins, enabled: false } })
    rerenderSettings({ settings: saved[0]! }, actions)
    expect(row(el, 'plugins')).toBeNull()
    const add = el.querySelector<HTMLButtonElement>('[data-picker-add="plugins"]')!
    expect(document.activeElement).toBe(add)
    await act(async () => { add.click() })
    expect(saved[1]?.picker).toEqual(initial.picker)
    rerenderSettings({ settings: saved[1]! }, actions)
    expect(menuIds(el)).toEqual(before)
    expect(document.activeElement?.closest('[data-picker-id]')?.getAttribute('data-picker-id')).toBe('plugins')
  })

  it('moves a source with the arrow keys and keeps the focus on it', async () => {
    const saved: SettingsRecord[] = []
    const initial = { ...settings, picker: defaultPickerSettings() }
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ settings: initial }, actions)
    const ids = () => menuIds(el)
    expect(ids().slice(0, 3)).toEqual(['files', 'agents', 'sessions'])
    const press = async (id: string, key: string) => { await act(async () => { row(el, id).querySelector('[data-part="move"]')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) }) }
    await press('files', 'ArrowUp')
    expect(saved).toHaveLength(0)
    expect(el.querySelector('.dsh_ref_drag_hint')?.getAttribute('aria-label')).toBe('Try dragging')
    await press('files', 'ArrowDown')
    expect(el.querySelector('.dsh_ref_drag_hint')).toBeNull()
    rerenderSettings({ settings: saved[0]! }, actions)
    expect(ids().slice(0, 3)).toEqual(['agents', 'files', 'sessions'])
    expect(document.activeElement?.closest('[data-picker-id]')?.getAttribute('data-picker-id')).toBe('files')
  })

  it('moves past a source outside the menu without changing where that one belongs', async () => {
    const saved: SettingsRecord[] = []
    const picker = defaultPickerSettings()
    picker.agents.enabled = false
    const el = renderSettings({ settings: { ...settings, picker } }, { save: async value => { saved.push(value) } })
    expect(menuIds(el).slice(0, 2)).toEqual(['files', 'sessions'])
    await act(async () => { row(el, 'files').querySelector('[data-part="move"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
    const next = saved[0]!.picker!
    expect([next.sessions.order, next.agents.order, next.files.order]).toEqual([0, 1, 2])
  })

  it('takes a source out at once and shows progress until the Host reloads it', async () => {
    const initial = { ...settings, picker: defaultPickerSettings() }
    const pending = deferred<boolean>()
    const calls: [string, boolean][] = []
    const actions = { setGroupPlugin: (group: string, enabled: boolean) => { calls.push([group, enabled]); return pending.promise } }
    const loaded = ['file', 'local-plugin', 'local-agent', 'menu']
    const el = renderSettings({ settings: initial, loadedSources: loaded }, actions)
    const add = () => el.querySelector<HTMLButtonElement>('[data-picker-add="agents"]')!
    openSource(el, 'agents')

    await act(async () => { row(el, 'agents').querySelector<HTMLButtonElement>('[data-part="toggle"]')!.click() })
    expect(row(el, 'agents')).toBeNull()
    expect(add().getAttribute('aria-busy')).toBe('true')
    expect(add().querySelector('[role="status"]')?.textContent).toBe(en['settings.sourceDisabling'])
    await act(async () => { add().click() })
    expect(calls).toEqual([['agents', false]])

    rerenderSettings({ settings: initial, loadedSources: loaded.filter(id => id !== 'local-agent') }, actions)
    await act(async () => { pending.resolve(true); await pending.promise })
    expect(add().hasAttribute('aria-busy')).toBe(false)
    expect(row(el, 'agents')).toBeNull()
  })

  it('folds Agents without chats and keeps a switched-off Agent in place', async () => {
    const stat = (agent: LocalAgent, conversations: number) => ({ agent, conversations, detected: true })
    const agents: LocalAgent[] = ['claude-code', 'codex', 'cursor', 'pi', 'gemini-cli']
    const current = { settings: { ...settings, enabledAgents: agents } }
    const el = renderSettings({ ...current, agentStats: [stat('claude-code', 4), stat('codex', 2), stat('cursor', 0), stat('pi', 0), stat('gemini-cli', 0)] })
    const details = openSource(el, 'agents')
    const names = () => Array.from(details.querySelectorAll('[data-local-agent]')).map(item => item.getAttribute('data-local-agent'))
    expect(names()).toHaveLength(2)
    await act(async () => { labelled(details, '3 more without chats').click() })
    expect(names()).toHaveLength(5)
    await act(async () => { labelled(details, 'Hide those without chats').click() })
    rerenderSettings({ settings: { ...settings, enabledAgents: ['claude-code'] }, agentStats: [stat('claude-code', 4), stat('codex', 0), stat('cursor', 0), stat('pi', 0), stat('gemini-cli', 0)] })
    expect(names()).toContain('codex')
  })

  it('omits web chat thinking by default and saves the choice to include it', async () => {
    const saved: SettingsRecord[] = []
    const thinking = toggleNamed(openSource(renderSettings({ settings }, { save: async value => { saved.push(value) } }), 'conversations'), en['page.thinking'])!
    expect(thinking.getAttribute('aria-checked')).toBe('false')
    await act(async () => { thinking.click() })
    expect(saved.at(-1)?.includeThinking).toBe(true)
  })

  it('keeps every chat by default and asks before a shorter range deletes some', async () => {
    const saved: SettingsRecord[] = []
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ settings }, actions)
    const details = openSource(el, 'conversations')
    const range = () => details.querySelector<HTMLButtonElement>('button[aria-label="Keep web chats for"]')!
    const chosen = () => range().textContent
    const pick = (name: string) => choose(range(), name)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    expect(chosen()).toBe('No limit')

    await pick('90 days')
    expect(confirm.mock.calls[0]?.[0]).toContain('deleted from this computer')
    expect(saved).toEqual([])
    await pick('90 days')
    expect(saved.at(-1)?.syncHistoryDays).toBe(90)

    // A number typed in an older version stays selected instead of being rounded.
    rerenderSettings({ settings: { ...settings, syncHistoryDays: 60 } }, actions)
    expect(chosen()).toBe('60 days')
    confirm.mockClear()
    await pick('1 year')
    expect(saved.at(-1)?.syncHistoryDays).toBe(365)
    await pick('No limit')
    expect(saved.at(-1)?.syncHistoryDays).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
    await pick('30 days')
    expect(confirm).toHaveBeenCalledOnce()
  })

  it('offers the OpenCLI path only when it was not found or was already set', () => {
    const el = renderSettings({ settings })
    const field = () => el.querySelector(`.dsh_ref_advanced input[aria-label="${en['settings.opencli']}"]`)
    openAdvanced(el)
    expect(field()).toBeNull()
    rerenderSettings({ settings, health: { version: '2.0.3', opencliCompatible: true } as SettingsSnapshot['health'] })
    expect(field()).toBeNull()
    rerenderSettings({ settings, health: { version: '', opencliCompatible: false } as SettingsSnapshot['health'] })
    expect(field()).not.toBeNull()
    rerenderSettings({ settings: { ...settings, opencliPath: 'C:/tools/opencli.exe' } })
    expect(field()).not.toBeNull()
  })

  it('shows a drive failure on the drive row and nowhere else', () => {
    const el = renderSettings({ settings, openListError: 'cannot read folder' })
    expect(row(el, 'drives').querySelector('[role="alert"]')?.textContent).toBe('cannot read folder')
    expect(el.querySelector('.dsh_ref_error')).toBeNull()
    rerenderSettings({ settings, openListError: `gateway/internal: ${DRIVE_STORE_UNREADABLE}` })
    expect(row(el, 'drives').querySelector('[role="alert"]')?.textContent).toBe(en['cloud.folderUnreadable'])
  })

  it('steps the rows of every group up to everything and back', async () => {
    const saved: SettingsRecord[] = []
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ settings: { ...settings, picker: defaultPickerSettings() } }, actions)
    const shown = () => rowBox(el).value || rowBox(el).placeholder
    const step = async (name: string) => { await act(async () => { labelled(el, name).click() }); rerenderSettings({ settings: saved.at(-1)! }, actions) }
    expect(shown()).toBe('3')
    await step('Fewer rows per group')
    expect(shown()).toBe('2')
    expect(row(el, 'files').querySelectorAll('.dsh_ref_at_row:not(.is_more)')).toHaveLength(2)
    await step('More rows per group')
    // Three rows is the stored default, which also keeps its longer list while searching.
    expect(saved.at(-1)?.picker).toEqual({ ...defaultPickerSettings(), exactRows: false })
    await step('More rows per group'); await step('More rows per group'); await step('More rows per group')
    expect(saved.at(-1)?.picker?.displayMode).toBe('native-scroll')
    expect(shown()).toBe('All')
    expect(labelled(el, 'More rows per group').disabled).toBe(true)
    await step('Fewer rows per group')
    expect(saved.at(-1)?.picker).toMatchObject({ displayMode: 'collapse', files: { limit: 8 }, skills: { limit: 8 } })
  })

  it('says so when groups were given different row counts in an older version', () => {
    const picker = defaultPickerSettings()
    picker.files.limit = 12
    const box = rowBox(renderSettings({ settings: { ...settings, picker } }))
    expect([box.value, box.placeholder]).toEqual(['', 'Mixed'])
  })

  it('takes a typed number of rows, everything when emptied, and keeps the old number on Escape', async () => {
    const saved: SettingsRecord[] = []
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ settings: { ...settings, picker: defaultPickerSettings() } }, actions)
    const type = async (text: string, key = 'Enter') => {
      const box = rowBox(el)
      act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text); box.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => { box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) })
      if (saved.length) rerenderSettings({ settings: saved.at(-1)! }, actions)
    }
    await type('9', 'Escape')
    expect([rowBox(el).value, saved.length]).toEqual(['3', 0])
    await type('3')
    expect(saved).toHaveLength(0)
    // Six is also the stored "not chosen" number, so it is marked as typed.
    await type('6')
    expect(rowBox(el).value).toBe('6')
    expect(saved.at(-1)?.picker).toMatchObject({ exactRows: true, files: { limit: 6 }, drives: { limit: 6 } })
    await type('1２x')
    expect(saved.at(-1)?.picker).toMatchObject({ exactRows: false, files: { limit: 12 } })
    await type('99')
    expect(rowBox(el).value).toBe('50')
    await type('0')
    expect(rowBox(el).value).toBe('1')
    await type('')
    expect([rowBox(el).value, rowBox(el).placeholder, saved.at(-1)?.picker?.displayMode]).toEqual(['', 'All', 'native-scroll'])
    await type('3')
    expect(saved.at(-1)?.picker).toEqual({ ...defaultPickerSettings(), exactRows: false })
  })

  it('sets a shortcut for a group and for one Agent in it', async () => {
    const saved: SettingsRecord[] = []
    const advanced = renderAdvanced({ settings: { ...settings, picker: defaultPickerSettings() }, agentStats: [{ agent: 'codex', conversations: 1, detected: true }] }, { save: async value => { saved.push(value) } })
    const field = () => advanced.querySelector<HTMLInputElement>('input[aria-label^="Shortcut"]')!
    const trigger = advanced.querySelector<HTMLButtonElement>('button[aria-label="Shortcut"]')!
    await act(async () => { type(field(), '@f: x') })
    expect(saved.at(-1)?.picker?.files.shortcut).toBe('fx')
    await choose(trigger, 'Codex')
    await act(async () => { type(field(), 'cx, cdx') })
    expect(saved.at(-1)?.picker?.agents.sourceAliases).toEqual({ codex: ['cx', 'cdx'] })
  })

  it('offers defaults only for changed options that lost their control', async () => {
    const saved: SettingsRecord[] = []
    const picker = defaultPickerSettings()
    expect(buttonNamed(renderAdvanced({ settings: { ...settings, picker } }), 'Restore defaults')).toBeUndefined()
    act(() => { root!.unmount() }); host!.remove()
    const changed = { ...settings, autoSyncMinutes: 15, picker: { ...picker, files: { ...picker.files, limit: 12, shortcut: 'f' }, groups: { notes: { ...picker.files, sort: 'name' as const } } } }
    const advanced = renderAdvanced({ settings: changed }, { save: async value => { saved.push(value) } })
    await act(async () => { buttonNamed(advanced, 'Restore defaults')!.click() })
    expect(saved).toEqual([{ ...changed, autoSyncMinutes: 60, picker: { ...picker, files: { ...picker.files, limit: 12, shortcut: 'f' }, groups: { notes: picker.files } } }])
  })

  it('starts a source-writing chat from the banner and leaves settings', () => {
    const calls: string[] = []
    const current: SettingsSnapshot = { settings: { ...settings, picker: defaultPickerSettings() }, loading: true }
    const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
    const props = { useWorkspaces: (() => []) as never, useScope, save: noop, sync: noop, cancel: noop, refresh: noop, setupAll: noop, discoverOpenCli: noop, installOpenCli: noop, useProfile: noop, install: noop, restartDaemon: noop, checkUpdate: noop, installUpdate: noop, browse: noop, deleteConversation: noop, clearProvider: noop, refreshStats: noop, t }
    const without = render(<ConversationSettings close={() => {}} {...props} />)
    expect(without.querySelector('.dsh_ref_locked_source')).toBeNull()
    const el = render(<ConversationSettings close={() => { calls.push('close') }} writeSource={() => { calls.push('write') }} {...props} />)
    const banner = el.querySelector('.dsh_ref_locked_source')!
    expect(banner.previousElementSibling?.classList.contains('dsh_ref_at')).toBe(true)
    expect(banner.hasAttribute('data-picker-id')).toBe(false)
    act(() => { banner.querySelector('button')!.click() })
    expect(calls).toEqual(['write', 'close'])
  })

  it('marks bundled and external plugin sources, and says what removing a bundled one unloads', () => {
    const current: SettingsSnapshot = { settings: { ...settings, picker: defaultPickerSettings() }, loading: true }
    const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
    const el = render(<ConversationSettings close={() => {}} useWorkspaces={(() => []) as never} useScope={useScope} save={noop} sync={noop} cancel={noop} refresh={noop} setupAll={noop} discoverOpenCli={noop} installOpenCli={noop} useProfile={noop} install={noop} restartDaemon={noop} checkUpdate={noop} installUpdate={noop} browse={noop} deleteConversation={noop} clearProvider={noop} refreshStats={noop} registeredGroups={() => [{ id: 'notes', label: 'Notes' }]} t={t} />)
    const badged = (selector: string) => Array.from(el.querySelectorAll(`[data-picker-id] ${selector}`)).map(badge => badge.closest('[data-picker-id]')?.getAttribute('data-picker-id')).sort()
    expect(badged('.dsh_ref_source_badge')).toEqual(['agents', 'conversations', 'drives', 'notes', 'plugins'])
    expect(badged('.dsh_ref_source_badge.is_external')).toEqual(['notes'])
    expect(row(el, 'agents').querySelector('[data-part="toggle"]')?.getAttribute('title')).toContain('reference-local-agent')
  })

})

describe('viability recovery actions', () => {
  it('runs the quiet health refresh when the settings panel opens', async () => {
    const quickRefreshOnOpen = vi.fn(async () => {})
    renderSettings({ settings, loading: false }, { quickRefreshOnOpen })
    await act(async () => {})
    expect(quickRefreshOnOpen).toHaveBeenCalledOnce()
  })

  it('does not report a connected extension as a problem after a quiet check', () => {
    const health = { ...healthyHealth, connectivityChecked: false, connectivityOk: false }
    expect(openSource(renderSettings({ settings, loading: false, health }), 'conversations').querySelector('.dsh_ref_check')).toBeNull()
  })

  it('offers a nonblocking extension upgrade and opens official Releases', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as unknown as Window)
    const health = { ...healthyHealth, extensionUpdateAvailable: true, latestExtensionVersion: '1.0.25', extensionCompatible: true }
    const el = renderSettings({ settings, loading: false, health })
    openSource(el, 'conversations')
    expect(el.querySelector('.dsh_ref_check>span.is_update')).not.toBeNull()
    const upgrade = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Official Releases')!
    const store = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Open extension store')!
    await act(async () => { store.click() })
    expect(open).toHaveBeenLastCalledWith(expect.stringContaining('chromewebstore.google.com'), '_blank')
    await act(async () => { upgrade.click() })
    expect(open).toHaveBeenLastCalledWith('https://github.com/jackwener/OpenCLI/releases', '_blank')
    open.mockReturnValue(null)
    await act(async () => { upgrade.click() })
    expect(el.querySelector('.dsh_ref_connection a')?.getAttribute('href')).toBe('https://github.com/jackwener/OpenCLI/releases')
    const sync = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Sync enabled sources now')!
    expect(sync.disabled).toBe(false)
  })

  it('blocks sync only for an explicitly incompatible extension', () => {
    const el = renderSettings({ settings, loading: false, health: { ...healthyHealth, extensionCompatible: false } })
    openSource(el, 'conversations')
    expect(el.textContent).toContain('is incompatible with OpenCLI')
    expect(Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Official Releases')).toBeDefined()
    expect(Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Sync enabled sources now')?.disabled).toBe(true)
  })

  it('offers a recheck for an unknown version without claiming incompatibility', () => {
    const el = renderSettings({ settings, loading: false, health: { ...healthyHealth, extensionVersion: undefined } })
    openSource(el, 'conversations')
    const check = Array.from(el.querySelectorAll('.dsh_ref_check')).find(item => item.textContent?.includes('Connected (version unknown)'))!
    expect(check.querySelector('span')?.classList.contains('is_neutral')).toBe(true)
    expect(check.querySelector('button')?.textContent).toBe('Recheck setup')
    expect(check.textContent).not.toContain('incompatible')
  })

  it('opens the extension store synchronously before setup starts', async () => {
    const order: string[] = []
    vi.spyOn(window, 'open').mockImplementation(() => {
      order.push('open')
      return { opener: window } as unknown as Window
    })
    const health = { ...healthyHealth, extensionConnected: false, extensionState: 'disconnected' as const, connectivityOk: false }
    const el = renderSettings({ settings, loading: false, health }, { setupAll: async opened => { order.push(`setup:${String(opened)}`) } })
    openSource(el, 'conversations')
    const button = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'One-click setup') as HTMLButtonElement

    await act(async () => { button.click() })
    expect(order).toEqual(['open', 'setup:true'])
  })

  it('locks setup synchronously against double clicks', async () => {
    let calls = 0
    let release: (() => void) | undefined
    const pending = new Promise<void>(resolve => { release = resolve })
    const el = renderSettings({ settings, loading: false, health: { ...healthyHealth, daemonRunning: false } }, {
      setupAll: async () => { calls++; await pending },
    })
    openSource(el, 'conversations')
    const button = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'One-click setup') as HTMLButtonElement

    act(() => { button.click(); button.click() })
    expect(calls).toBe(1)
    await act(async () => { release?.(); await pending })
  })

  it('shows a normal link when the extension-store popup is blocked', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    const health = { ...healthyHealth, extensionConnected: false, extensionState: 'disconnected' as const, connectivityOk: false }
    const el = renderSettings({ settings, loading: false, health })
    openSource(el, 'conversations')
    const button = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'One-click setup') as HTMLButtonElement

    await act(async () => { button.click() })
    expect(el.querySelector('.dsh_ref_connection a')?.textContent).toBe('Open extension store')
  })

  it('offers installation and discovery when OpenCLI is missing', async () => {
    const called: string[] = []
    const health: Health = {
      ...healthyHealth, version: '', opencliCompatible: false, daemonRunning: false, daemonStale: false,
      extensionConnected: false, extensionState: 'daemon-offline', connectivityOk: false,
      pluginInstalled: false, adapterCompatible: false,
    }
    const el = renderSettings({ settings, loading: false, health }, {
      installOpenCli: async () => { called.push('install') }, discoverOpenCli: async () => { called.push('discover') },
    })
    openSource(el, 'conversations')
    const row = el.querySelector('.dsh_ref_check') as HTMLElement
    const buttons = Array.from(row.querySelectorAll('button')) as HTMLButtonElement[]

    await act(async () => { buttons[0]!.click() })
    expect(called).toEqual(['install'])
    await act(async () => { buttons[1]!.click() })
    expect(called).toEqual(['install', 'discover'])
  })

  it('lets the user select a connected profile from the failing check row', async () => {
    const selected: string[] = []
    const health = { ...healthyHealth, extensionConnected: false, extensionState: 'profile-required' as const, connectivityOk: false, profileCount: 2 }
    const profiles = [
      { id: 'work-id', alias: 'work', connected: true, isDefault: false },
      { id: 'personal-id', alias: 'personal', connected: true, isDefault: false },
    ]
    const el = renderSettings({ settings, loading: false, health, profiles }, { useProfile: async profile => { selected.push(profile) } })
    openSource(el, 'conversations')
    const trigger = el.querySelector<HTMLButtonElement>('.dsh_ref_check_profile .dsh_ref_menu_trigger')!
    await act(async () => { trigger.click() })
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'work')!
    await act(async () => { option.click() })
    const button = Array.from(el.querySelectorAll('.dsh_ref_check_profile button')).find(item => item.textContent === 'Use this profile') as HTMLButtonElement
    await act(async () => { button.click() })
    expect(selected).toEqual(['work-id'])
  })
})

function setNativeValue(element: HTMLInputElement | HTMLSelectElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')
  descriptor?.set?.call(element, value)
}
