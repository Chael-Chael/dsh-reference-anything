import { expect, it, vi } from 'vitest'
import { connectProblem, createChatConnector, type ConnectOperations } from '../src/client/connect-chats.ts'
import type { Health, SyncStatus } from '../src/client/remote.ts'
import type { ChatProvider } from '../src/wire.ts'

const healthy: Health = {
  version: '2.0.3', daemon: '', pluginInstalled: true, daemonRunning: true, extensionConnected: true, extensionState: 'connected',
  opencliCompatible: true, daemonStale: false, connectivityOk: true, connectivityChecked: true, adapterCommandsReady: true, adapterCompatible: true, updateAvailable: false,
}
const noExtension: Health = { ...healthy, extensionConnected: false, extensionState: 'disconnected', connectivityOk: false }
type Row = SyncStatus['providerProgress'][number]
const job = (rows: Array<Pick<Row, 'provider' | 'phase'> & Partial<Row>>, status: SyncStatus['status']): SyncStatus => ({
  jobId: 'j', status, providers: rows.map(row => row.provider), completed: 0, total: 0, providerProgress: rows.map(row => ({ completed: 0, total: 0, ...row })),
})
/** Every platform reads its list, unless `outcome` says otherwise. */
function connector(outcome: Partial<Record<ChatProvider, Partial<Row>>> = {}, overrides: Partial<ConnectOperations> = {}) {
  const enabled: ChatProvider[] = []
  const operations = {
    setup: vi.fn(async () => healthy as Health | undefined), probe: vi.fn(async () => healthy as Health | undefined), signIn: vi.fn(async () => {}),
    sync: vi.fn(async (providers: ChatProvider[]) => job(providers.map(provider => ({ provider, phase: 'complete', ...outcome[provider] })), 'partial')),
    enable: vi.fn(async (provider: ChatProvider) => { enabled.push(provider) }), ...overrides,
  }
  return { ...createChatConnector(operations), operations, enabled, outcome }
}

it('names the first missing part', () => {
  expect(connectProblem(healthy)).toBeUndefined()
  expect(connectProblem(undefined, 'offline')).toEqual({ kind: 'setup', error: 'offline' })
  expect(connectProblem({ ...healthy, version: '', versionError: 'not found' })).toEqual({ kind: 'opencli', error: 'not found' })
  expect(connectProblem(noExtension, 'Browser started, but the OpenCLI extension did not connect')).toEqual({ kind: 'extension' })
  expect(connectProblem({ ...healthy, extensionCompatible: false })).toEqual({ kind: 'extension-version' })
  expect(connectProblem({ ...noExtension, extensionState: 'daemon-offline', daemonError: 'stopped' })).toEqual({ kind: 'setup', error: 'stopped' })
  expect(connectProblem({ ...noExtension, extensionState: 'profile-disconnected' })).toEqual({ kind: 'browser' })
  expect(connectProblem({ ...healthy, connectivityOk: false, doctorError: 'timeout' })).toEqual({ kind: 'browser', error: 'timeout' })
  expect(connectProblem({ ...healthy, adapterCompatible: false, pluginError: 'old' })).toEqual({ kind: 'setup', error: 'old' })
})

it('switches a platform on only after its own list was read', async () => {
  const run = connector({ claude: { phase: 'failed', signedOut: true, error: 'not logged in' }, gemini: { phase: 'failed', error: 'boom' }, kimi: { phase: 'partial' } })
  await run.connect(['chatgpt', 'claude', 'gemini', 'kimi'])
  expect(run.enabled).toEqual(['chatgpt', 'kimi'])
  expect(run.getSnapshot()).toEqual({ running: false, stage: undefined, problem: undefined, platforms: {
    chatgpt: { phase: 'connected' }, kimi: { phase: 'connected' },
    claude: { phase: 'signed-out', error: 'not logged in' }, gemini: { phase: 'failed', error: 'boom' },
  } })
})

it('retries only the platform that failed, without installing anything again after a sign-in', async () => {
  const run = connector({ claude: { phase: 'failed', signedOut: true } })
  await run.connect(['chatgpt', 'claude'])
  delete run.outcome.claude
  await run.connect(['claude'])
  expect(run.enabled).toEqual(['chatgpt', 'claude'])
  expect(vi.mocked(run.operations.sync).mock.calls.map(call => call[0])).toEqual([['chatgpt', 'claude'], ['claude']])
  expect(run.operations.setup).toHaveBeenCalledOnce()
})

it('stops before any sync when a part is missing, and continues once the extension is there', async () => {
  const run = connector({}, {
    setup: vi.fn<ConnectOperations['setup']>().mockRejectedValueOnce(new Error('Browser started, but the OpenCLI extension did not connect')).mockResolvedValue(healthy),
    probe: vi.fn<ConnectOperations['probe']>().mockResolvedValue(noExtension),
  })
  await run.connect(['chatgpt'])
  expect(run.getSnapshot()).toMatchObject({ running: false, problem: { kind: 'extension' }, platforms: {} })
  expect(run.operations.sync).not.toHaveBeenCalled()
  // Back in the window, but the extension was not added: nothing is installed or started.
  await run.recheck(['chatgpt'])
  expect(run.operations.setup).toHaveBeenCalledOnce()
  vi.mocked(run.operations.probe).mockResolvedValue(healthy)
  await run.recheck(['chatgpt'])
  await vi.waitFor(() => { expect(run.enabled).toEqual(['chatgpt']) })
  expect(run.getSnapshot().problem).toBeUndefined()
})

it('stores the account first for platforms read without the browser', async () => {
  const run = connector({}, { signIn: vi.fn(async (provider: ChatProvider) => { if (provider === 'doubao') throw new Error('check login') }) })
  await run.connect(['doubao', 'qwen', 'claude'])
  expect(vi.mocked(run.operations.signIn).mock.calls.map(call => call[0])).toEqual(['doubao', 'qwen'])
  expect(vi.mocked(run.operations.sync).mock.calls[0]![0]).toEqual(['qwen', 'claude'])
  expect(run.getSnapshot().platforms.doubao).toEqual({ phase: 'signed-out', error: 'check login' })
  expect(run.enabled).toEqual(['qwen', 'claude'])
})

it('reports a lost sync and a failed save instead of a connection', async () => {
  const lost = connector({}, { sync: vi.fn(async () => undefined) })
  await lost.connect(['claude'])
  expect(lost.getSnapshot().platforms.claude).toEqual({ phase: 'failed' })
  const refused = connector({}, { sync: vi.fn(async () => { throw new Error('no answer') }) })
  await refused.connect(['claude'])
  expect(refused.getSnapshot().platforms.claude).toEqual({ phase: 'failed', error: 'no answer' })
  const unsaved = connector({}, { enable: vi.fn(async () => { throw new Error('disk full') }) })
  await unsaved.connect(['claude'])
  expect(unsaved.getSnapshot().platforms.claude).toEqual({ phase: 'failed', error: 'disk full' })
  expect([...lost.enabled, ...refused.enabled, ...unsaved.enabled]).toEqual([])
})

it('lets a platform chosen during a run join it', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const run = connector({}, { setup: vi.fn(async () => { await gate; return healthy }) })
  const first = run.connect(['chatgpt'])
  await run.connect(['claude'])
  release()
  await first
  expect(run.enabled).toEqual(['chatgpt', 'claude'])
  expect(run.operations.setup).toHaveBeenCalledOnce()
})
