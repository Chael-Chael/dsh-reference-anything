// @vitest-environment jsdom
/** What the browser half asks the Host for, counted against a fake Remote. */
import type { Context } from '@deepseek-ai/cordis'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { SettingsSnapshot } from '../src/client/components.tsx'
import { apply } from '../src/client/index.ts'
import { defaultPickerSettings, settingsRecordSchema } from '../src/wire.ts'

const ok = <T,>(value: T) => ({ ok: true as const, value })
const settings = settingsRecordSchema.parse({
  opencliPath: 'opencli', profile: '', detailConcurrency: 2, autoSync: false,
  autoSyncMinutes: 60, historyMode: 'metadata-only', picker: defaultPickerSettings(),
})
const STATS = { provider: 'chatgpt', conversations: 3, lastSyncedAt: '2026-01-01T00:00:00.000Z', status: 'ready' }
const STORAGE = { bytes: 1, conversations: 3, remoteMissing: 0, oldAccountConversations: 0 }

interface Panel {
  hooks: { scope: { getSnapshot(): SettingsSnapshot; subscribe(listener: () => void): () => void } }
  sync(providers: string[], mode: string): Promise<void>
  refresh(): Promise<void>
  refreshStats(): Promise<void>
  refreshOpenList(polling?: boolean): Promise<void>
  openListDisconnect(): Promise<void>
  clearProvider(provider: string): Promise<void>
  tokenConnect(provider: string, disconnect: boolean): Promise<void>
  save(value: unknown): Promise<boolean>
}
interface Dock { suggest(draft: string, skip: ReadonlySet<string>, signal: AbortSignal): Promise<readonly unknown[]> }

const teardown: Array<() => unknown> = []
afterEach(async () => {
  for (const dispose of teardown.splice(0).reverse()) await dispose()
  vi.useRealTimers()
})

/** Mount the client over a fake Host; `calls` lists every Remote method in call order. */
async function mount(overrides: Record<string, (...args: never[]) => unknown> = {}, cwd: Record<string, string> = {}, ready = 'chatImportStatus') {
  const calls: string[] = []
  const answers: Record<string, (...args: never[]) => unknown> = {
    settingsGet: () => ok(settings), sources: () => ok(['web-chat', 'local-agent', 'cloud-drive', 'local-plugin']),
    stats: () => ok([STATS]), storageStats: () => ok(STORAGE), driveStatus: () => ok({ systemTempDirectory: '/tmp' }),
    agentStats: () => ok([]), localPlugins: () => ok([]), chatImportStatus: () => ok({ state: 'ready', version: '1' }),
    quickHealth: () => ok({ version: '2.0.3' }), health: () => ok({ version: '2.0.3', daemonRunning: true }), profiles: () => ok([]),
    openListStatus: () => ok({ state: 'install', installed: false }), updateStatus: () => ok({ updateAvailable: false }),
    catalog: () => ok({ items: [], complete: true }), agentSearch: () => ok([]), clearProvider: () => ok(3), ...overrides,
  }
  const remote = Object.fromEntries(Object.keys(answers).map(name => [name, async (...args: never[]) => {
    calls.push(name)
    return answers[name]!(...args)
  }]))
  const effects: Array<Promise<unknown>> = []
  let panel!: Panel
  let dock!: (sessionId: string) => Dock
  const inputTriggers = {
    registerSource: (_source: InputTriggerSource) => () => {},
    sessionOf: () => ({ track: () => {}, menu: { subscribe: () => () => {}, getSnapshot: () => ({ open: false }) } }),
  }
  const ctx = {
    effect: (run: () => unknown) => { effects.push(Promise.resolve(run())) },
    remote: { $mount: async () => () => {} }, reflect: { get: () => remote },
    inputTriggers, get: (name: string) => name === 'inputTriggers' ? inputTriggers : undefined,
    locale: { register: () => () => {}, bind: () => (key: string) => key },
    sessions: {
      scope: () => ({}), binding: () => undefined,
      list: { getSnapshot: () => ({ byId: Object.fromEntries(Object.entries(cwd).map(([id, value]) => [id, { cwd: value }])) }), subscribe: () => () => {} },
    },
    slots: {
      inject: (_name: string, run: () => unknown) => run(),
      register: (section: { name: string; inject: (sessionId?: string) => unknown }) => {
        if (section.name === 'settings.section') panel = section.inject() as Panel
        else dock = sessionId => section.inject(sessionId) as Dock
      },
    },
  } as unknown as Context
  apply(ctx)
  const disposers = await Promise.all(effects)
  teardown.push(async () => { for (const dispose of disposers.reverse()) if (typeof dispose === 'function') await dispose() })
  await vi.waitFor(() => expect(calls).toContain(ready))
  await new Promise(resolve => setTimeout(resolve))
  return { calls, panel, dock, state: () => panel.hooks.scope.getSnapshot(), count: (name: string) => calls.filter(call => call === name).length }
}

const running = { jobId: 'j', status: 'running', providers: ['chatgpt'], completed: 0, total: 0, providerProgress: [{ provider: 'chatgpt', phase: 'listing', completed: 0, total: 0 }] }

it('keeps following a sync after one failed progress query', async () => {
  let asked = 0
  const host = await mount({ syncStart: () => ok('j'), syncStatus: () => {
    asked++
    if (asked === 2) return { ok: false, error: { code: 'gateway/internal', message: 'connection lost' } }
    return ok(asked < 4 ? running : { ...running, status: 'complete', providerProgress: [{ provider: 'chatgpt', phase: 'complete', completed: 1, total: 1 }] })
  } })
  vi.useFakeTimers()
  await host.panel.sync(['chatgpt'], 'incremental')
  expect(host.state().sync?.status).toBe('running')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(host.state().error).toContain('connection lost')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(host.state().sync?.status).toBe('complete')
  expect(host.state().error).toBeUndefined()
})

it('unlocks the sync button when progress stays unreachable or the Host forgot the job', async () => {
  const lost = await mount({ syncStart: () => ok('j'), syncStatus: () => ({ ok: false, error: { code: 'gateway/internal', message: 'connection lost' } }) })
  vi.useFakeTimers()
  await lost.panel.sync(['chatgpt'], 'incremental')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(lost.state().sync).toBeUndefined()
  expect(lost.state().error).toContain('connection lost')
  const asked = lost.count('syncStatus')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(lost.count('syncStatus')).toBe(asked)
  vi.useRealTimers()

  const forgotten = await mount({ syncStart: () => ok('j'), syncStatus: () => ok(undefined) })
  await forgotten.panel.sync(['chatgpt'], 'incremental')
  expect(forgotten.state().sync).toBeUndefined()
})

it('unlocks the sync button when progress queries never get an answer', async () => {
  const host = await mount({ syncStart: () => ok('j'), syncStatus: () => new Promise(() => {}) })
  vi.useFakeTimers()
  void host.panel.sync(['chatgpt'], 'incremental')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(host.state().sync?.status).toBe('running')
  await vi.advanceTimersByTimeAsync(40_000)
  expect(host.state().sync).toBeUndefined()
  expect(host.state().error).toContain('did not answer')
})

it('keeps the system temp directory when statistics or storage are read again', async () => {
  let conversations = 3
  const host = await mount({ stats: () => ok([{ ...STATS, conversations }]) })
  expect(host.state().storage?.systemTempDirectory).toBe('/tmp')
  conversations = 4
  await host.panel.refreshStats()
  expect(host.state().storage?.systemTempDirectory).toBe('/tmp')
  const before = host.count('storageStats')
  conversations = 0
  await host.panel.clearProvider('chatgpt')
  expect(host.state().storage?.systemTempDirectory).toBe('/tmp')
  expect(host.count('storageStats') - before).toBe(1)
})

it('does not re-render the panel for a statistics poll that found nothing new', async () => {
  const host = await mount()
  const rendered = vi.fn()
  host.panel.hooks.scope.subscribe(rendered)
  await host.panel.refreshStats()
  expect(rendered).not.toHaveBeenCalled()
})

it('reads settings and statistics together, so saved @ settings apply one round trip sooner', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const order: string[] = []
  const mounted = mount({
    settingsGet: async () => { order.push('settings'); await gate; return ok(settings) },
    stats: async () => { order.push('stats'); return ok([STATS]) },
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  const beforeSettingsAnswered = [...order]
  release()
  await mounted
  expect(beforeSettingsAnswered).toEqual(['settings', 'stats'])
})

it('lists browser profiles beside the health probe, and again only when the probe started the daemon', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let known: unknown[] = [{ id: 'p', connected: true, isDefault: true }]
  const host = await mount({
    health: async () => { await gate; return ok({ version: '2.0.3', daemonRunning: true }) },
    profiles: () => ok(known),
  })
  const first = host.panel.refresh()
  await new Promise(resolve => setTimeout(resolve))
  expect(host.count('profiles')).toBe(1)
  release()
  await first
  expect(host.count('profiles')).toBe(1)
  expect(host.state().profiles).toHaveLength(1)
  // The doctor probe can start the daemon: an empty list read beside it is not the answer.
  known = []
  const second = host.panel.refresh()
  await vi.waitFor(() => expect(host.count('profiles')).toBe(2))
  known = [{ id: 'late', connected: true, isDefault: true }]
  await second
  expect(host.count('profiles')).toBe(3)
  expect(host.state().profiles).toMatchObject([{ id: 'late' }])
})

it('polls an indexing drive with mounts and status only', async () => {
  const host = await mount({
    openListStatus: () => ok({ state: 'running', installed: true, mode: 'managed' }),
    openListDrivers: () => ok([{ name: 'Local', fields: [] }]), openListMounts: () => ok([]),
  })
  await vi.waitFor(() => expect(host.state().openListDrivers).toHaveLength(1))
  host.calls.length = 0
  await host.panel.refreshOpenList(true)
  expect(host.calls).toEqual(['openListMounts', 'openListStatus'])
  expect(host.state().openListDrivers).toHaveLength(1)
  host.calls.length = 0
  await host.panel.refreshOpenList()
  expect(host.calls).toContain('openListDrivers')
})

it('keeps drive failures off the page error and an action failure past the next refresh', async () => {
  const failed = (message: string) => ({ ok: false, error: { code: 'x', message } })
  let status: () => unknown = () => failed('folder locked')
  let disconnect: () => unknown = () => failed('disconnect refused')
  const host = await mount({ openListStatus: () => status(), openListDisconnect: () => disconnect() })
  await vi.waitFor(() => expect(host.state().openListError).toContain('folder locked'))
  expect(host.state().error).toBeUndefined()
  status = () => ok({ state: 'install', installed: false })
  await host.panel.refreshOpenList()
  expect(host.state().openListError).toBeUndefined()
  await expect(host.panel.openListDisconnect()).rejects.toThrow('disconnect refused')
  await host.panel.refreshOpenList()
  expect(host.state().openListError).toContain('disconnect refused')
  disconnect = () => ok(undefined)
  await host.panel.openListDisconnect()
  expect(host.state().openListError).toBeUndefined()
})

it('shares recommendation candidates between sessions of one workspace', async () => {
  const host = await mount({}, { a: '/project', b: '/project', c: '/elsewhere' })
  const signal = new AbortController().signal
  const draft = 'compare the login flow with the previous design'
  for (const session of ['a', 'b', 'a']) await host.dock(session).suggest(draft, new Set(), signal)
  expect(host.count('agentSearch')).toBe(1)
  await host.dock('c').suggest(draft, new Set(), signal)
  expect(host.count('agentSearch')).toBe(2)
})

it('does not fetch a plugin catalogue for the settings panel', async () => {
  const host = await mount()
  await vi.waitFor(() => expect(host.state().agentStats).toEqual([]))
  expect(host.count('localPlugins')).toBe(0)
})

it('keeps the menu and Agent choices when an account is connected', async () => {
  // The reply is the Web-chat source's own record: its Agents are out of date and it has no menu.
  let connected = false
  const { picker: _picker, ...webChatOnly } = settings
  const host = await mount({
    settingsGet: () => ok({ ...settings, enabledAgents: ['codex'], enabledProviders: connected ? ['kimi'] : [] }),
    tokenConnect: () => { connected = true; return ok({ ...webChatOnly, enabledProviders: ['kimi'] }) },
  })
  await host.panel.tokenConnect('kimi', false)
  expect(host.state().settings).toMatchObject({ enabledProviders: ['kimi'], enabledAgents: ['codex'], picker: settings.picker })
})

it('never saves the placeholder settings shown before the Host answered', async () => {
  const host = await mount({ settingsGet: () => ({ ok: false, error: { code: 'gateway/internal', message: 'not ready' } }), settingsUpdate: (value: never) => ok(value) }, {}, 'settingsGet')
  expect(await host.panel.save(host.state().settings)).toBe(false)
  expect(host.count('settingsUpdate')).toBe(0)
})
