// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ConversationSettings, ManageConversations, PAGE_SIZE, type BrowseState, type SettingsSnapshot } from '../src/client/components.tsx'
import type { Health, ManagedConversation } from '../src/client/remote.ts'
import { en } from '../src/client/locale.ts'
import { pickDirectoryWithError } from '../src/client/directory-picker.ts'
import { ALL_LOCAL_AGENTS, defaultPickerSettings, type LocalAgent, type SettingsRecord } from '../src/wire.ts'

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

// Each source adds its own settings section and all of them together make a page
// of 2,000 elements, so a test loads only the sources it is about.
const NONE: readonly string[] = []
const CHAT_ONLY = ['web-chat']
const DRIVE_ONLY = ['cloud-drive']

const healthyHealth: Health = {
  version: '1.8.6', daemon: 'Daemon: running', pluginInstalled: true, updateAvailable: false, daemonRunning: true,
  extensionConnected: true, extensionState: 'connected', extensionVersion: '1.0.24', opencliCompatible: true,
  daemonVersion: '1.8.6', daemonStale: false, connectivityOk: true, connectivityChecked: true,
  pluginVersion: '0.2.1', adapterCommandsReady: true, adapterCompatible: true,
}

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
  pickCloudDriveDownloadDirectory?: () => Promise<string | null>
  pickAgentDirectory?: (agent: LocalAgent) => Promise<void>
  openCloudDriveDownloadDirectory?: () => Promise<void>
  setGroupPlugin?: (group: string, enabled: boolean) => Promise<boolean>
}
function settingsElement(current: SettingsSnapshot, actions: SettingsActions = {}) {
  const noop = async () => {}
  const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
  return <ConversationSettings close={() => {}} useWorkspaces={(() => []) as never}
    useScope={useScope} save={actions.save ?? noop} sync={noop} cancel={noop} refresh={actions.refresh ?? noop} quickRefreshOnOpen={actions.quickRefreshOnOpen ?? noop}
    setupAll={actions.setupAll ?? noop} discoverOpenCli={actions.discoverOpenCli ?? noop} installOpenCli={actions.installOpenCli ?? noop}
    useProfile={actions.useProfile ?? noop} install={actions.install ?? noop} restartDaemon={noop} checkUpdate={actions.checkUpdate ?? noop} installUpdate={actions.installUpdate ?? noop} browse={noop} deleteConversation={noop}
    clearProvider={noop} refreshStats={noop} pickCloudDriveDownloadDirectory={actions.pickCloudDriveDownloadDirectory}
    pickAgentDirectory={actions.pickAgentDirectory} openCloudDriveDownloadDirectory={actions.openCloudDriveDownloadDirectory} setGroupPlugin={actions.setGroupPlugin} t={t} />
}
function renderSettings(current: SettingsSnapshot, actions: SettingsActions = {}): HTMLElement {
  return render(settingsElement(current, actions))
}
function rerenderSettings(current: SettingsSnapshot, actions: SettingsActions = {}): HTMLElement {
  act(() => { root!.render(settingsElement(current, actions)) })
  return host!
}

describe('cloud-drive download directory', () => {
  it('expands aliases independently and places the drag handle before the switch', () => {
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings })
    const row = el.querySelector<HTMLElement>('[data-picker-id="agents"]')!
    const other = el.querySelector<HTMLElement>('[data-picker-id="files"]')!
    expect(row.firstElementChild?.className).toBe('dsh_ref_picker_order')
    expect(row.querySelector<HTMLElement>('.dsh_ref_picker_aliases')!.hidden).toBe(true)
    act(() => { row.querySelector<HTMLButtonElement>('.dsh_ref_picker_expand')!.click() })
    expect(row.querySelector<HTMLElement>('.dsh_ref_picker_aliases')!.hidden).toBe(false)
    expect(other.querySelector<HTMLElement>('.dsh_ref_picker_aliases')!.hidden).toBe(true)
    expect(el.querySelector('.dsh_ref_alias_section')).toBeNull()
  })
  const directoryInput = (el: HTMLElement) => el.querySelector<HTMLInputElement>('input[aria-label="Cloud-drive download directory"]')!

  it('opens the active download directory', async () => {
    const open = vi.fn(async () => {})
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings }, { openCloudDriveDownloadDirectory: open })
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Open directory')!.click() })
    expect(open).toHaveBeenCalledOnce()
  })

  it('distinguishes the system temporary directory from a custom directory', () => {
    const system = renderSettings({ loadedSources: DRIVE_ONLY, settings, storage: { bytes: 0, conversations: 0, remoteMissing: 0, oldAccountConversations: 0, systemTempDirectory: 'C:\\Temp' } })
    expect(system.querySelector('.dsh_ref_cloud_download_state')).toBeNull()
    expect(directoryInput(system).placeholder).toBe('C:\\Temp')
    expect(directoryInput(system).value).toBe('')

    act(() => { root!.unmount() }); host!.remove()
    const custom = renderSettings({ loadedSources: DRIVE_ONLY, settings: { ...settings, cloudDriveDownloadDirectory: 'D:\\Reference Downloads' } })
    expect(custom.querySelector('.dsh_ref_cloud_download_state')).toBeNull()
    expect(directoryInput(custom).value).toBe('D:\\Reference Downloads')
  })

  it('saves a manually entered host path verbatim on blur or Enter', async () => {
    const saved: SettingsRecord[] = []
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings }, { save: async value => { saved.push(value) } })
    const input = directoryInput(el)

    await act(async () => { setNativeValue(input, '/var/tmp/Drive Cache '); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(saved.at(-1)?.cloudDriveDownloadDirectory).toBe('/var/tmp/Drive Cache ')

    await act(async () => { setNativeValue(input, '\\\\server\\share\\cache'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(saved.at(-1)?.cloudDriveDownloadDirectory).toBe('\\\\server\\share\\cache')
  })

  it('rolls manual, picker, and reset failures back to the configured directory', async () => {
    const stable = '/var/tmp/stable'
    let save = vi.fn(async (_value: SettingsRecord) => false)
    let el = renderSettings({ loadedSources: DRIVE_ONLY, settings: { ...settings, cloudDriveDownloadDirectory: stable } }, { save })
    let input = directoryInput(el)

    await act(async () => { setNativeValue(input, '/var/tmp/rejected'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(input.value).toBe(stable)

    act(() => { root!.unmount() }); host!.remove()
    save = vi.fn(async (_value: SettingsRecord) => false)
    el = renderSettings({ loadedSources: DRIVE_ONLY, settings: { ...settings, cloudDriveDownloadDirectory: stable } }, { save, pickCloudDriveDownloadDirectory: async () => '/var/tmp/picked' })
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!.click() })
    expect(directoryInput(el).value).toBe(stable)

    act(() => { root!.unmount() }); host!.remove()
    save = vi.fn(async (_value: SettingsRecord) => { throw new Error('save failed') })
    el = renderSettings({ loadedSources: DRIVE_ONLY, settings: { ...settings, cloudDriveDownloadDirectory: stable } }, { save })
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Use system temporary directory')!.click() })
    expect(directoryInput(el).value).toBe(stable)
  })

  it('serializes rapid saves and rolls back to the last successful value', async () => {
    const first = deferred<boolean | void>()
    const second = deferred<boolean | void>()
    const save = vi.fn((_value: SettingsRecord) => save.mock.calls.length === 1 ? first.promise : second.promise)
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings: { ...settings, cloudDriveDownloadDirectory: '/stable' } }, { save })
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
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings: stable }, actions)
    const input = directoryInput(el)

    act(() => { setNativeValue(input, '/var/tmp/pending path'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    await act(async () => { await Promise.resolve() })
    const [choose, reset] = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button'))
    expect(input.disabled).toBe(true)
    expect(choose?.disabled).toBe(true)
    expect(reset?.disabled).toBe(true)

    rerenderSettings({ loadedSources: DRIVE_ONLY, settings: { ...stable, cloudDriveDownloadDirectory: '/var/tmp/pending path' } }, actions)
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
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings: { ...settings, cloudDriveDownloadDirectory: '/var/tmp/references' } }, { save })
    const reset = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Use system temporary directory')!

    await act(async () => { reset.click() })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ cloudDriveDownloadDirectory: '' }))
  })

  it('saves the directory selected by the host picker', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const pickCloudDriveDownloadDirectory = vi.fn(async () => 'C:\\Users\\alice\\Downloads')
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings }, { save, pickCloudDriveDownloadDirectory })
    const choose = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!

    await act(async () => { choose.click() })
    expect(pickCloudDriveDownloadDirectory).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ cloudDriveDownloadDirectory: 'C:\\Users\\alice\\Downloads' }))
  })

  it('does not save when the host picker is cancelled', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings }, { save, pickCloudDriveDownloadDirectory: async () => null })
    const choose = Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_cloud_download button')).find(button => button.textContent === 'Choose folder')!

    await act(async () => { choose.click() })
    expect(save).not.toHaveBeenCalled()
  })

  it('disables the chooser while the host picker is active', async () => {
    const selected = deferred<string | null>()
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings }, { pickCloudDriveDownloadDirectory: () => selected.promise })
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
    const el = renderSettings({ loadedSources: DRIVE_ONLY, settings }, {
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

describe('local agent settings', () => {
  it('renders all 36 agents beside provider settings and saves an individual toggle', async () => {
    const save = vi.fn(async (_value: SettingsRecord) => {})
    const el = renderSettings({ settings }, { save })
    const cards = el.querySelectorAll('[data-local-agent]')
    expect(cards).toHaveLength(36)
    for (const card of Array.from(cards)) expect(card.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
    expect(el.querySelector('[data-local-agent=trae]')?.textContent).toContain('Import only')
    expect(Array.from(cards).map(card => card.getAttribute('data-local-agent'))).toContain('codex')
    const codex = el.querySelector('[data-local-agent="codex"] button[role="switch"]') as HTMLButtonElement
    await act(async () => { codex.click() })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ enabledAgents: ALL_LOCAL_AGENTS.filter(agent => agent !== 'codex') }))
  })
})

describe('settings update bar', () => {
  const currentUpdate = { currentVersion: '0.2.1', latestVersion: '0.2.1', updateAvailable: false, checkedAt: Date.now() }

  it('places the settings workspace directly below the update bar', () => {
    const el = renderSettings({ loadedSources: NONE, settings, update: currentUpdate })
    const header = el.querySelector('.dsh_ref_header')!
    const update = el.querySelector('.dsh_ref_update_bar')!
    const workspace = el.querySelector('.dsh_ref_workspace')!

    expect(header.compareDocumentPosition(update) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(update.nextElementSibling).toBe(workspace)
  })

  it('puts the GitHub repository link immediately to the right of check updates', async () => {
    const checkUpdate = vi.fn(async () => {})
    const el = renderSettings({ loadedSources: NONE, settings, update: currentUpdate }, { checkUpdate })
    const actions = el.querySelector('.dsh_ref_update_actions')!
    const [check, github] = Array.from(actions.children)

    expect(check?.textContent).toBe('Check for updates')
    expect(github?.textContent).toBe('GitHub')
    expect(github).toMatchObject({ tagName: 'A' })
    expect((github as HTMLAnchorElement).href).toBe('https://github.com/Chael-Chael/dsh-reference-anything')
    expect((github as HTMLAnchorElement).target).toBe('_blank')

    await act(async () => { (check as HTMLButtonElement).click() })
    expect(checkUpdate).toHaveBeenCalledOnce()
  })

  it('installs an available version only after confirmation', async () => {
    const installUpdate = vi.fn(async () => {})
    const update = { ...currentUpdate, latestVersion: '0.2.2', updateAvailable: true }
    const el = renderSettings({ loadedSources: NONE, settings, update }, { installUpdate })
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
    const el = renderSettings({ loadedSources: NONE, settings, update })

    expect(el.querySelector('.dsh_ref_update_notes')).toBeNull()
    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_update_actions button')).find(button => button.textContent === 'View release notes')!.click() })
    expect(el.querySelector('.dsh_ref_update_notes')?.textContent).toContain('Faster sync')
    expect(el.querySelector('.dsh_ref_update_markdown h2')?.textContent).toBe('New')
    expect(el.querySelector('.dsh_ref_update_markdown strong')?.textContent).toBe('Faster')
    expect(el.querySelector<HTMLAnchorElement>('.dsh_ref_update_markdown a')?.target).toBe('_blank')
    expect(el.querySelector<HTMLAnchorElement>('.dsh_ref_update_notes > a')?.href).toBe('https://example.com/v0.2.2')
  })

  it('shows the installed version release notes when up to date', async () => {
    const el = renderSettings({ loadedSources: NONE, settings, update: { ...currentUpdate, releaseNotes: 'Current release notes' } })

    await act(async () => { Array.from(el.querySelectorAll<HTMLButtonElement>('.dsh_ref_update_actions button')).find(button => button.textContent === 'View release notes')!.click() })
    expect(el.querySelector('.dsh_ref_update_notes')?.textContent).toContain('Current release notes')
  })
})

describe('local agent source selection', () => {
  it('shows recognized conversation counts and lets each Agent choose a directory', async () => {
    const pick = vi.fn(async (_agent: LocalAgent) => {})
    const el = renderSettings({ settings, agentStats: [{ agent: 'claude-code', conversations: 7 }] }, { pickAgentDirectory: pick })
    const card = el.querySelector<HTMLElement>('[data-local-agent="claude-code"]')!
    expect(card.textContent).toContain('7chats')
    await act(async () => { Array.from(card.querySelectorAll('button')).find(button => button.textContent === 'Custom location')!.click() })
    expect(pick).toHaveBeenCalledWith('claude-code')
  })
  it('places Agent and cloud-drive details in their own cards', () => {
    const el = renderSettings({ settings, openListMounts: [
      { id: '1', name: '/work', driver: 'OneDrive', enabled: true, status: 'ready' },
      { id: '2', name: '/archive', driver: 'Aliyundrive', enabled: true, status: 'ready' },
    ] })
    const providerGrid = el.querySelector('.dsh_ref_chat > .dsh_ref_provider_grid')!
    const agentCard = el.querySelector('.dsh_ref_agent_sources')!
    const driveCard = el.querySelector('.dsh_ref_drive_sources')!
    const cloudSetup = el.querySelector('.dsh_ref_cloud')!
    expect(agentCard.querySelectorAll('[data-local-agent]')).toHaveLength(36)
    expect(driveCard.contains(providerGrid) || agentCard.contains(providerGrid)).toBe(false)
    expect(driveCard.contains(cloudSetup)).toBe(true)
    expect(driveCard.textContent).toContain('/work')
    expect(driveCard.textContent).toContain('/archive')
  })
})

describe('adapter viability repair', () => {
  it('keeps only one-click setup in service actions because row actions already handle repairs', () => {
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, health: healthyHealth })
    const actions = el.querySelector('.dsh_ref_service_actions')!

    expect(actions.querySelectorAll('button')).toHaveLength(1)
    expect(actions.textContent).toBe('One-click setup')
  })

  it('shows an import failure and offers a working repair action', async () => {
    const install = vi.fn(async () => {})
    const health: Health = {
      ...healthyHealth, adapterCommandsReady: false, adapterCompatible: false,
      pluginError: "⚠ Plugin dsh-chat-history/chatgpt.js: Cannot find package '@jackwener/opencli'",
    }
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, health }, { install })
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
    ['showImport', 'Quick conversation import', true],
    ['showSummary', 'Generate handoff summary', false],
    ['skipConfirmation', 'Confirm conversation import', false],
  ] as const)('saves and restores the %s local-agent action switch', async (key, label, initialValue) => {
    const saved: SettingsRecord[] = []
    const initial = { ...settings, picker: defaultPickerSettings() }
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ loadedSources: ['local-agent'], settings: initial }, actions)
    const toggle = () => el.querySelector<HTMLButtonElement>(`.dsh_ref_agents_section button[role="switch"][aria-label="${label}"]`)!
    const checked = key === 'skipConfirmation' ? !initialValue : initialValue
    expect(toggle().closest('.dsh_ref_agent_actions')?.textContent).toContain('dsh-chat-import')
    expect(toggle().getAttribute('aria-checked')).toBe(String(checked))
    await act(async () => { toggle().click() })
    expect(saved[0]?.picker).toEqual({ ...initial.picker, agents: { ...initial.picker.agents, [key]: !initialValue } })
    rerenderSettings({ loadedSources: ['local-agent'], settings: saved[0]! }, actions)
    expect(toggle().getAttribute('aria-checked')).toBe(String(!checked))
  })

  it('saves the local-plugin switch off and on without changing other sources', async () => {
    const saved: SettingsRecord[] = []
    const initial = { ...settings, picker: defaultPickerSettings() }
    const actions = { save: async (value: SettingsRecord) => { saved.push(value) } }
    const el = renderSettings({ loadedSources: ['local-plugin'], settings: initial }, actions)
    const toggle = () => el.querySelector<HTMLButtonElement>('[data-picker-id="plugins"] button[role="switch"]')!
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    await act(async () => { toggle().click() })
    expect(saved[0]?.picker).toEqual({ ...initial.picker, plugins: { ...initial.picker.plugins, enabled: false } })
    rerenderSettings({ loadedSources: ['local-plugin'], settings: saved[0]! }, actions)
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    await act(async () => { toggle().click() })
    expect(saved[1]?.picker).toEqual(initial.picker)
  })

  it('orders the source sections like the @ groups', () => {
    const base = defaultPickerSettings()
    const picker = { ...base, conversations: { ...base.conversations, order: 1 }, plugins: { ...base.plugins, order: 2 }, drives: { ...base.drives, order: 3 }, agents: { ...base.agents, order: 4 } }
    const el = renderSettings({ settings: { ...settings, picker }, loadedSources: ['file', 'web-chat', 'local-plugin', 'local-agent', 'cloud-drive', 'menu'] })
    const order = Array.from(el.querySelectorAll('.dsh_ref_chat_section, .dsh_ref_plugin_section, .dsh_ref_drive_section, .dsh_ref_agents_section')).map(node => node.className.match(/dsh_ref_(\w+)_section/u)?.[1])
    expect(order).toEqual(['chat', 'plugin', 'drive', 'agents'])
  })

  it('moves a source switch at once and shows progress until the Host reloads it', async () => {
    const initial = { ...settings, picker: defaultPickerSettings() }
    const pending = deferred<boolean>()
    const calls: [string, boolean][] = []
    const actions = { setGroupPlugin: (group: string, enabled: boolean) => { calls.push([group, enabled]); return pending.promise } }
    const loaded = ['file', 'local-plugin', 'local-agent', 'menu']
    const el = renderSettings({ settings: initial, loadedSources: loaded }, actions)
    const row = () => el.querySelector<HTMLElement>('[data-picker-id="plugins"] .dsh_ref_picker_toggle')!
    const toggle = () => row().querySelector<HTMLButtonElement>('button[role="switch"]')!
    expect(el.querySelector('.dsh_ref_plugin_section')).not.toBeNull()

    await act(async () => { toggle().click() })
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(toggle().disabled).toBe(true)
    expect(row().getAttribute('aria-busy')).toBe('true')
    expect(row().querySelector('[role="status"]')?.textContent).toBe(en['settings.sourceDisabling'])
    expect(el.querySelector('.dsh_ref_plugin_section')?.classList.contains('is_source_pending')).toBe(true)
    await act(async () => { toggle().click() })
    expect(calls).toEqual([['plugins', false]])

    rerenderSettings({ settings: initial, loadedSources: loaded.filter(id => id !== 'local-plugin') }, actions)
    await act(async () => { pending.resolve(true); await pending.promise })
    expect(row().classList.contains('is_pending')).toBe(false)
    expect(toggle().disabled).toBe(false)
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(el.querySelector('.dsh_ref_plugin_section')).toBeNull()
  })

  it('omits web chat thinking by default and saves the choice to include it', async () => {
    const saved: SettingsRecord[] = []
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings }, { save: async value => { saved.push(value) } })
    const trigger = el.querySelector<HTMLButtonElement>('button[aria-label="Include thinking in references"]')!
    expect(trigger.textContent).toBe('Omit (recommended)')
    act(() => { trigger.click() })
    const include = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"], [role="option"]')).find(item => item.textContent === 'Include')!
    await act(async () => { include.click() })
    expect(saved.at(-1)?.includeThinking).toBe(true)
  })

  it('defaults the chat history range to unlimited and saves days or unlimited', async () => {
    const saved: SettingsRecord[] = []
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings }, { save: async value => { saved.push(value) } })
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Sync conversations from the last N days"]')!

    expect(input.value).toBe('')
    expect(input.placeholder).toBe('Unlimited')
    await act(async () => { setNativeValue(input, '60'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(saved.at(-1)?.syncHistoryDays).toBe(60)
    await act(async () => { setNativeValue(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(saved.at(-1)?.syncHistoryDays).toBeNull()
  })

  it('allows a picker limit to be temporarily empty, then validates it on commit', () => {
    const saved: SettingsRecord[] = []
    const current: SettingsSnapshot = { loadedSources: NONE, settings: { ...settings, picker: defaultPickerSettings() }, loading: true }
    const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
    const el = render(<ConversationSettings close={() => {}} useWorkspaces={(() => []) as never} useScope={useScope} save={async value => { saved.push(value) }} sync={noop} cancel={noop} refresh={noop} setupAll={noop} discoverOpenCli={noop} installOpenCli={noop} useProfile={noop} install={noop} restartDaemon={noop} checkUpdate={noop} installUpdate={noop} browse={noop} deleteConversation={noop} clearProvider={noop} refreshStats={noop} t={t} />)
    const input = el.querySelector('.dsh_ref_picker_limit input') as HTMLInputElement

    act(() => { setNativeValue(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(input.value).toBe('')
    expect(saved).toHaveLength(0)
    act(() => { input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(input.value).toBe('6')
    expect(saved).toHaveLength(0)

    act(() => { setNativeValue(input, '12'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => { input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(saved.at(-1)?.picker?.commands.limit).toBe(12)
  })

  it('switches the picker from collapse controls to native DSH scrolling', async () => {
    const saved: SettingsRecord[] = []
    const current: SettingsSnapshot = { loadedSources: NONE, settings: { ...settings, picker: defaultPickerSettings() }, loading: true }
    const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
    const el = render(<ConversationSettings close={() => {}} useWorkspaces={(() => []) as never} useScope={useScope} save={async value => { saved.push(value) }} sync={noop} cancel={noop} refresh={noop} setupAll={noop} discoverOpenCli={noop} installOpenCli={noop} useProfile={noop} install={noop} restartDaemon={noop} checkUpdate={noop} installUpdate={noop} browse={noop} deleteConversation={noop} clearProvider={noop} refreshStats={noop} t={t} />)
    const trigger = el.querySelector<HTMLButtonElement>('.dsh_ref_render_mode .dsh_ref_menu_trigger')!
    await act(async () => { trigger.click() })
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'No collapse (native)')!
    await act(async () => { option.click() })
    expect(saved.at(-1)?.picker?.displayMode).toBe('native-scroll')
  })

  it('starts a source-writing chat from the banner and leaves settings', () => {
    const calls: string[] = []
    const current: SettingsSnapshot = { loadedSources: NONE, settings: { ...settings, picker: defaultPickerSettings() }, loading: true }
    const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
    const props = { useWorkspaces: (() => []) as never, useScope, save: noop, sync: noop, cancel: noop, refresh: noop, setupAll: noop, discoverOpenCli: noop, installOpenCli: noop, useProfile: noop, install: noop, restartDaemon: noop, checkUpdate: noop, installUpdate: noop, browse: noop, deleteConversation: noop, clearProvider: noop, refreshStats: noop, t }
    const without = render(<ConversationSettings close={() => {}} {...props} />)
    expect(without.querySelector('.dsh_ref_locked_source')).toBeNull()
    const el = render(<ConversationSettings close={() => { calls.push('close') }} writeSource={() => { calls.push('write') }} {...props} />)
    const banner = el.querySelector('.dsh_ref_locked_source')!
    expect(banner.parentElement?.classList.contains('dsh_ref_picker_list')).toBe(true)
    expect(banner.parentElement?.lastElementChild).toBe(banner)
    expect(banner.hasAttribute('data-picker-id')).toBe(false)
    act(() => { banner.querySelector('button')!.click() })
    expect(calls).toEqual(['write', 'close'])
  })

  it('marks plugin-provided @ sources with a badge', () => {
    const current: SettingsSnapshot = { loadedSources: NONE, settings: { ...settings, picker: defaultPickerSettings() }, loading: true }
    const useScope = ((selector: (value: SettingsSnapshot) => unknown) => selector(current)) as never
    const el = render(<ConversationSettings close={() => {}} useWorkspaces={(() => []) as never} useScope={useScope} save={noop} sync={noop} cancel={noop} refresh={noop} setupAll={noop} discoverOpenCli={noop} installOpenCli={noop} useProfile={noop} install={noop} restartDaemon={noop} checkUpdate={noop} installUpdate={noop} browse={noop} deleteConversation={noop} clearProvider={noop} refreshStats={noop} registeredGroups={() => [{ id: 'notes', label: 'Notes' }]} t={t} />)
    const badged = Array.from(el.querySelectorAll('.dsh_ref_picker_row')).filter(row => row.querySelector('.dsh_ref_source_badge')).map(row => row.getAttribute('data-picker-id')).sort()
    expect(badged).toEqual(['agents', 'conversations', 'drives', 'notes', 'plugins'])
    expect(Array.from(el.querySelectorAll('.dsh_ref_source_badge.is_external')).map(badge => badge.closest('[data-picker-id]')?.getAttribute('data-picker-id'))).toEqual(['notes'])
    expect(el.querySelector('[data-picker-id="agents"] .dsh_ref_source_badge')?.getAttribute('title')).toContain('reference-local-agent')
  })

})

describe('viability recovery actions', () => {
  it('runs the quiet health refresh when the settings panel opens', async () => {
    const quickRefreshOnOpen = vi.fn(async () => {})
    renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false }, { quickRefreshOnOpen })
    await act(async () => {})
    expect(quickRefreshOnOpen).toHaveBeenCalledOnce()
  })

  it('shows a connected extension as not yet connectivity-verified after a quiet check', () => {
    const health = { ...healthyHealth, connectivityChecked: false, connectivityOk: false }
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health })
    const row = Array.from(el.querySelectorAll('.dsh_ref_check')).find(item => item.textContent?.includes('Extension connected; connectivity not verified'))!
    expect(row.querySelector('span')?.classList.contains('is_neutral')).toBe(true)
    expect(row.querySelector('span')?.textContent).toBe('•')
    expect(row.querySelector('small')?.classList.contains('is_warning')).toBe(false)
  })

  it('disables setup while settings data is still loading', () => {
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: true })
    const button = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'One-click setup') as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('offers a nonblocking extension upgrade and opens official Releases', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as unknown as Window)
    const health = { ...healthyHealth, extensionUpdateAvailable: true, latestExtensionVersion: '1.0.25', extensionCompatible: true }
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health })
    expect(el.querySelector('.dsh_ref_check>span.is_update')).not.toBeNull()
    const upgrade = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Official Releases')!
    const store = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Open extension store')!
    await act(async () => { store.click() })
    expect(open).toHaveBeenLastCalledWith(expect.stringContaining('chromewebstore.google.com'), '_blank')
    await act(async () => { upgrade.click() })
    expect(open).toHaveBeenLastCalledWith('https://github.com/jackwener/OpenCLI/releases', '_blank')
    open.mockReturnValue(null)
    await act(async () => { upgrade.click() })
    expect(el.querySelector('.dsh_ref_store_fallback a')?.getAttribute('href')).toBe('https://github.com/jackwener/OpenCLI/releases')
    const sync = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Sync enabled sources now')!
    expect(sync.disabled).toBe(false)
  })

  it('blocks sync only for an explicitly incompatible extension', () => {
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health: { ...healthyHealth, extensionCompatible: false } })
    expect(el.textContent).toContain('is incompatible with OpenCLI')
    expect(Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Official Releases')).toBeDefined()
    expect(Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'Sync enabled sources now')?.disabled).toBe(true)
  })

  it('offers a recheck for an unknown version without claiming incompatibility', () => {
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health: { ...healthyHealth, extensionVersion: undefined } })
    const row = Array.from(el.querySelectorAll('.dsh_ref_check')).find(item => item.textContent?.includes('Connected (version unknown)'))!
    expect(row.querySelector('span')?.classList.contains('is_neutral')).toBe(true)
    expect(row.querySelector('button')?.textContent).toBe('Recheck setup')
    expect(row.textContent).not.toContain('incompatible')
  })

  it('opens the extension store synchronously before setup starts', async () => {
    const order: string[] = []
    vi.spyOn(window, 'open').mockImplementation(() => {
      order.push('open')
      return { opener: window } as unknown as Window
    })
    const health = { ...healthyHealth, extensionConnected: false, extensionState: 'disconnected' as const, connectivityOk: false }
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health }, { setupAll: async opened => { order.push(`setup:${String(opened)}`) } })
    const button = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'One-click setup') as HTMLButtonElement

    await act(async () => { button.click() })
    expect(order).toEqual(['open', 'setup:true'])
  })

  it('locks setup synchronously against double clicks', async () => {
    let calls = 0
    let release: (() => void) | undefined
    const pending = new Promise<void>(resolve => { release = resolve })
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health: healthyHealth }, {
      setupAll: async () => { calls++; await pending },
    })
    const button = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'One-click setup') as HTMLButtonElement

    act(() => { button.click(); button.click() })
    expect(calls).toBe(1)
    await act(async () => { release?.(); await pending })
  })

  it('shows a normal link when the extension-store popup is blocked', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    const health = { ...healthyHealth, extensionConnected: false, extensionState: 'disconnected' as const, connectivityOk: false }
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health })
    const button = Array.from(el.querySelectorAll('button')).find(item => item.textContent === 'One-click setup') as HTMLButtonElement

    await act(async () => { button.click() })
    expect(el.querySelector('.dsh_ref_store_fallback a')?.textContent).toBe('Open extension store')
  })

  it('offers installation and discovery when OpenCLI is missing', async () => {
    const called: string[] = []
    const health: Health = {
      ...healthyHealth, version: '', opencliCompatible: false, daemonRunning: false, daemonStale: false,
      extensionConnected: false, extensionState: 'daemon-offline', connectivityOk: false,
      pluginInstalled: false, adapterCompatible: false,
    }
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health }, {
      installOpenCli: async () => { called.push('install') }, discoverOpenCli: async () => { called.push('discover') },
    })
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
    const el = renderSettings({ loadedSources: CHAT_ONLY, settings, loading: false, health, profiles }, { useProfile: async profile => { selected.push(profile) } })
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
