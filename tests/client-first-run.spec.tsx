// @vitest-environment jsdom
/** The first-run guide over the real client half and a made-up Host. */
import type { Context } from '@deepseek-ai/cordis'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client/index.ts'
import { en } from '../src/client/locale.ts'
import { defaultSettingsRecord, type ChatProvider, type GuideState, type SettingsRecord } from '../src/wire.ts'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ok = <T,>(value: T) => ({ ok: true as const, value })
const HEALTHY = { version: '2.0.3', daemon: '', pluginInstalled: true, daemonRunning: true, extensionConnected: true, extensionState: 'connected', opencliCompatible: true,
  daemonStale: false, connectivityOk: true, connectivityChecked: true, adapterCommandsReady: true, adapterCompatible: true, updateAvailable: false }
const NO_EXTENSION = { ...HEALTHY, extensionConnected: false, extensionState: 'disconnected', connectivityOk: false }
const translate = (key: string, params?: Record<string, unknown>) => (en[key as keyof typeof en] ?? key).replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? name))

const teardown: Array<() => unknown> = []
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  document.body.innerHTML = '<div id="root"><div data-composer-input tabindex="0"></div></div>'
})
afterEach(async () => {
  for (const dispose of teardown.splice(0).reverse()) await act(async () => { await dispose() })
  vi.unstubAllGlobals()
})

interface Options {
  fresh?: boolean; guide?: GuideState; settings?: Partial<SettingsRecord>; agents?: Array<{ agent: string; conversations: number }>
  health?: object; stats?: object[]; failed?: Partial<Record<ChatProvider, object>>; project?: boolean; session?: boolean
}
async function mount({ fresh = true, guide = 'none', settings = {}, agents = [], health = HEALTHY, stats = [], failed = {}, project = true, session = true }: Options = {}) {
  const host = { settings: { ...defaultSettingsRecord(), ...settings }, guide, health, failed, calls: [] as string[] }
  let jobs: ChatProvider[] = []
  const answers: Record<string, (input: never) => unknown> = {
    settingsGet: () => host.settings, settingsUpdate: (value: SettingsRecord) => host.settings = value,
    onboardingGet: () => ({ fresh, guide: host.guide }), onboardingSet: (input: { guide: GuideState }) => { host.guide = input.guide; return { fresh, guide: host.guide } },
    sources: () => ['web-chat', 'local-agent', 'cloud-drive', 'local-plugin'], stats: () => stats,
    storageStats: () => ({ bytes: 0, conversations: 0, remoteMissing: 0, oldAccountConversations: 0 }), driveStatus: () => ({ systemTempDirectory: '/tmp' }),
    agentStats: () => agents, localPlugins: () => [], chatImportStatus: () => ({ state: 'ready', version: '1' }), quickHealth: () => host.health, health: () => host.health,
    profiles: () => [{ id: 'p', connected: true, isDefault: true }], openListStatus: () => ({ state: 'install', installed: false }),
    updateStatus: () => ({ currentVersion: '0.6.0', latestVersion: '0.6.0', updateAvailable: false, checkedAt: Date.now() }), catalog: () => ({ items: [], complete: true }),
    syncStart: ({ providers }: { providers: ChatProvider[] }) => { jobs = providers; return 'j' },
    syncStatus: () => ({ jobId: 'j', status: 'complete', providers: jobs, completed: 0, total: 0,
      providerProgress: jobs.map(provider => ({ provider, phase: 'complete', completed: 1, total: 1, ...host.failed[provider] })) }),
    restartDaemon: () => { throw new Error('the OpenCLI extension did not connect') }, tokenConnect: () => host.settings,
  }
  const remote = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, async (input: never) => {
    host.calls.push(name)
    try { return ok(answer(input)) } catch (error) { return { ok: false, error: { code: 'x', message: (error as Error).message } } }
  }]))
  const sources = new Map<string, InputTriggerSource>()
  const effects: Array<Promise<unknown>> = []
  let Step: ComponentType<{ complete(): void }> | undefined
  const track = vi.fn()
  const controller = { track, pick: () => {}, menu: { set: () => {}, subscribe: () => () => {}, getSnapshot: () => ({ open: false, groups: [] }) } }
  const inputTriggers = { registerSource: (source: InputTriggerSource) => { sources.set(source.name, source); return () => {} }, sessionOf: () => controller }
  const bail = vi.fn((..._args: unknown[]) => true)
  let main = session
  const startSession = vi.fn(() => { main = project })
  const ctx = {
    effect: (run: () => unknown) => { effects.push(Promise.resolve(run())) },
    remote: { $mount: async () => () => {} }, reflect: { get: () => remote }, inputTriggers, get: (name: string) => name === 'inputTriggers' ? inputTriggers : undefined,
    locale: { register: () => () => {}, bind: () => translate, subscribe: () => () => {}, getSnapshot: () => ({ active: 'en' }) }, uiWorkspace: { startSession },
    sessions: { scope: () => ({ bail }), binding: () => undefined, list: { getSnapshot: () => ({ phase: 'ready', ids: [], byId: main ? { s1: { retainedBy: { mainView: 1 } } } : {} }), subscribe: () => () => {} } },
    slots: { inject: (_name: string, run: () => unknown) => run(), register: (slot: { name: string; inject?: (sessionId: string) => unknown }, component: typeof Step) => {
      if (slot.name === 'settings.onboarding') Step = component
      // The composer of the open conversation, which is what starts tracking its draft.
      if (slot.name === 'conversation.input.dock') slot.inject!('s1')
    } },
  } as unknown as Context
  await act(async () => {
    apply(ctx)
    const disposers = await Promise.all(effects)
    teardown.push(async () => { for (const dispose of disposers.reverse()) if (typeof dispose === 'function') await dispose() })
  })
  await vi.waitFor(() => { expect(host.calls).toContain('chatImportStatus') })
  const complete = vi.fn()
  /** What the host does over an empty conversation. */
  const showStep = async () => {
    const container = document.createElement('div'); document.getElementById('root')!.append(container)
    const root = createRoot(container)
    teardown.push(() => { root.unmount() })
    await act(async () => { if (Step) root.render(createElement(Step, { complete })) })
  }
  const menuRows = () => sources.get('External conversations')?.candidates({ sessionId: 's1' as never }, { query: '', position: 'inline', drilled: false, signal: new AbortController().signal })
  const connectRow = async () => (await menuRows())?.find(row => row.name === en['firstRun.menuConnect'])
  return { host, sources, bail, startSession, complete, showStep, menuRows, connectRow, registered: () => Step !== undefined, draft: (text: string) => { controller.track(text, text.length, { tier: 'plain' }, 7) } }
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const text = () => dialog()?.textContent ?? ''
const button = (label: string) => {
  const found = Array.from(dialog()!.querySelectorAll<HTMLElement>('button, a')).find(node => (node.getAttribute('aria-label') ?? node.textContent) === label || node.textContent === label)
  if (!found) throw new Error(`no "${label}" in: ${text()}`)
  return found
}
const click = async (label: string) => { await act(async () => { button(label).click(); await new Promise(resolve => setTimeout(resolve)) }) }
const until = async (check: () => void) => {
  // React draws only when `act` ends, so look between short ones.
  for (let left = 150; ; left--) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    try { check(); return } catch (error) { if (left === 0) throw error }
  }
}

it('walks a new user through sources, one platform and the real @ menu', async () => {
  const run = await mount({ agents: [{ agent: 'claude-code', conversations: 128 }, { agent: 'codex', conversations: 64 }, { agent: 'zed', conversations: 0 }] })
  await run.showStep()
  expect(document.getElementById('root')!.inert).toBe(true)
  expect(text()).toContain('Claude Code128')
  expect(text()).not.toContain('Zed')
  expect(text()).not.toContain('Project files')
  await act(async () => { dialog()!.querySelector<HTMLElement>('[role="switch"][aria-label="Codex"]')!.click() })
  await until(() => { expect(run.host.settings.enabledAgents).not.toContain('codex') })
  expect(run.host.settings.enabledAgents).toContain('claude-code')
  expect(text()).toContain('Codex64')
  await click('Continue')
  expect(dialog()!.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0)
  expect(button('Not now')).toBeTruthy()
  await click('Claude')
  await click('Connect')
  await until(() => { expect(run.host.settings.enabledProviders).toEqual(['claude']) })
  await until(() => { button('Continue') })
  await click('Continue')
  run.draft('look at')
  await click('Open the @ menu')
  await until(() => { expect(run.bail).toHaveBeenCalled() })
  // One `@` typed after a space; nothing is sent.
  expect(run.bail.mock.calls.map(call => call.slice(1))).toEqual([['slash/input-insert-text', { text: ' @', span: { start: 7, end: 7, draftRev: 7 } }]])
  expect(dialog()).toBeNull()
  expect(document.getElementById('root')!.inert).toBe(false)
  expect(run.host.guide).toBe('finished')
  expect(run.complete).toHaveBeenCalled()
})

it('offers project files when this computer has no Agent records, and connects nothing by default', async () => {
  const run = await mount()
  await run.showStep()
  await until(() => { expect(text()).toContain('Project files') })
  await act(async () => { dialog()!.querySelector<HTMLElement>('[role="switch"]')!.click() })
  await until(() => { expect(run.host.settings.picker!.files.enabled).toBe(false) })
  await click('Continue'); await click('Not now')
  expect(text()).toContain('Try it')
  expect(run.host.calls).not.toContain('syncStart')
  expect(run.host.settings.enabledProviders).toEqual([])
})

it.each(['Escape', 'Skip'])('%s ends it for good', async way => {
  const run = await mount()
  await run.showStep()
  expect(run.host.guide).toBe('started')
  if (way === 'Skip') await click('Skip')
  else await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(dialog()).toBeNull()
  expect(run.host.guide).toBe('skipped')
  const later = await mount({ guide: run.host.guide })
  expect(later.registered()).toBe(false)
})

it('does not end when the user clicks beside it', async () => {
  const run = await mount()
  await run.showStep()
  await act(async () => { (dialog()!.parentElement!.firstElementChild as HTMLElement).click() })
  expect(dialog()).not.toBeNull()
  expect(run.host.guide).toBe('started')
})

it('never appears for someone with saved settings or synced chats, and returns after a reload', async () => {
  expect((await mount({ fresh: false })).registered()).toBe(false)
  expect((await mount({ fresh: false, guide: 'finished' })).registered()).toBe(false)
  const reloaded = await mount({ fresh: false, guide: 'started' })
  await reloaded.showStep()
  expect(dialog()).not.toBeNull()
})

it('explains a missing extension, continues when it is back, and lets the user go on without it', async () => {
  const run = await mount({ health: NO_EXTENSION })
  await run.showStep()
  await click('Continue'); await click('ChatGPT')
  expect(text()).toContain(en['firstRun.installs'])
  await click('Connect')
  await until(() => { expect(text()).toContain(en['firstRun.noExtension']) })
  expect(button('Open extension store').getAttribute('href')).toContain('chromewebstore.google.com')
  expect(button('Check again')).toBeTruthy()
  expect(button('Continue')).toBeTruthy()
  expect(run.host.settings.enabledProviders).toEqual([])
  expect(run.host.calls).not.toContain('syncStart')
  run.host.health = HEALTHY
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  await until(() => { expect(run.host.settings.enabledProviders).toEqual(['chatgpt']) })
})

it('says who is signed out, where to sign in, and retries only that platform', async () => {
  const run = await mount({ failed: { claude: { phase: 'failed', signedOut: true, error: 'login expired' } } })
  await run.showStep()
  await click('Continue'); await click('ChatGPT'); await click('Claude'); await click('Connect')
  await until(() => { expect(text()).toContain(`Claude ${en['firstRun.signedOut']}`) })
  expect(button('Sign in Claude').getAttribute('href')).toBe('https://claude.ai/')
  await until(() => { expect(run.host.settings.enabledProviders).toEqual(['chatgpt']) })
  run.host.failed = {}
  await click('Retry Claude')
  await until(() => { expect(run.host.settings.enabledProviders).toEqual(['chatgpt', 'claude']) })
})

it('says so when no project is open, and stays open', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const run = await mount({ project: false, session: false })
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    await run.showStep()
    const press = async (label: string) => { await act(async () => { button(label).click(); await vi.advanceTimersByTimeAsync(4_000) }) }
    await press('Continue'); await press('Not now'); await press('Open the @ menu')
    expect(run.startSession).toHaveBeenCalledOnce()
    expect(text()).toContain(en['firstRun.noProject'])
    expect(run.bail).not.toHaveBeenCalled()
    expect(run.host.guide).toBe('started')
  } finally { vi.useRealTimers() }
})

it('opens connection steps when setup is missing, even with cached chats', async () => {
  const fresh = await mount({ fresh: false })
  const row = await fresh.connectRow()
  await act(async () => { fresh.sources.get('External conversations')!.onPick({ candidate: row!, session: { sessionId: 's1' } } as never) })
  expect(text()).toContain(en['firstRun.connectTitle'])
  expect(fresh.host.calls).not.toContain('syncStart')
  await click('Skip')
  // Opened by an existing user: their state is not touched.
  expect(fresh.host.guide).toBe('none')

  const chats = [{ provider: 'claude', conversations: 3, lastSyncedAt: '2026-01-01T00:00:00.000Z', status: 'ready' }]
  expect(await (await mount({ fresh: false, settings: { enabledProviders: ['claude'] }, stats: chats, health: NO_EXTENSION })).connectRow()).toBeDefined()
  expect(await (await mount({ fresh: false, settings: { enabledProviders: ['claude'] }, health: NO_EXTENSION })).connectRow()).toBeDefined()
  expect(await (await mount({ fresh: false, settings: { enabledProviders: ['claude'] }, stats: chats, health: { ...HEALTHY, version: '' } })).connectRow()).toBeDefined()
})

it('asks for confirmation before the sync row starts a job', async () => {
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.stubGlobal('confirm', confirm)
  const run = await mount({ fresh: false, settings: { enabledProviders: ['claude'] } })
  const row = (await run.menuRows())?.[0]
  expect(row?.name).toContain(en['menu.syncAll'])
  const pickSync = async () => act(async () => {
    run.sources.get('External conversations')!.onPick({ candidate: row!, session: { sessionId: 's1' } } as never)
  })
  await pickSync()
  expect(confirm).toHaveBeenCalledOnce()
  expect(run.host.calls).not.toContain('syncStart')
  await pickSync()
  expect(run.host.calls.filter(call => call === 'syncStart')).toHaveLength(1)
})
