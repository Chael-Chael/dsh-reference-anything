import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ChatProvider } from '../wire.ts'
import { setupReady, type SetupStage } from './health.ts'
import type { Health, SyncStatus } from './remote.ts'

/** What is missing before any platform can be read. */
export type ConnectProblem = 'opencli' | 'extension' | 'extension-version' | 'browser' | 'setup'
export interface PlatformConnection {
  phase: 'waiting' | 'reading' | 'connected' | 'signed-out' | 'failed'
  error?: string
}
export interface ConnectState {
  running: boolean
  stage?: SetupStage
  problem?: { kind: ConnectProblem; error?: string }
  platforms: Partial<Record<ChatProvider, PlatformConnection>>
}

export interface ConnectOperations {
  /** Install and start what is missing; resolves with the health measured afterwards. */
  setup(stage: (value: SetupStage) => void): Promise<Health | undefined>
  /** Look again without installing or starting anything. */
  probe(): Promise<Health | undefined>
  /** Store the account of a platform that is read without the browser. */
  signIn(provider: ChatProvider): Promise<void>
  /** Read the chat lists; undefined when the outcome was lost. */
  sync(providers: ChatProvider[], progress: (status: SyncStatus) => void): Promise<SyncStatus | undefined>
  /** Switch one platform on. */
  enable(provider: ChatProvider): Promise<void>
}

export interface ChatConnector {
  getSnapshot(): ConnectState
  subscribe(listener: () => void): () => void
  /** Connect these platforms; while a run is going on they join it. */
  connect(providers: readonly ChatProvider[]): Promise<void>
  /** After the user added the extension: continue when it is there, otherwise change nothing. */
  recheck(providers: readonly ChatProvider[]): Promise<void>
}

/** Read through a stored account, which has to be made before their first sync. */
const ACCOUNT_FIRST: ReadonlySet<ChatProvider> = new Set(['qwen', 'qianwen', 'doubao'])

/** Name the first missing part, or undefined when everything works. */
export function connectProblem(health: Health | undefined, error?: string): ConnectState['problem'] {
  const detail = (...candidates: Array<string | undefined>) => { const found = candidates.find(Boolean); return found ? { error: found } : {} }
  if (!health) return { kind: 'setup', ...detail(error) }
  if (!health.version || !health.opencliCompatible) return { kind: 'opencli', ...detail(error, health.versionError) }
  if (health.extensionCompatible === false) return { kind: 'extension-version' }
  if (!health.extensionConnected) {
    if (health.extensionState === 'disconnected') return { kind: 'extension' }
    if (health.extensionState === 'daemon-offline') return { kind: 'setup', ...detail(error, health.daemonError) }
    return { kind: 'browser', ...detail(error) }
  }
  if (error) return { kind: 'setup', error }
  if (setupReady(health)) return undefined
  if (!health.connectivityOk) return { kind: 'browser', ...detail(health.doctorError) }
  return { kind: 'setup', ...detail(health.pluginError, health.daemonError) }
}

/**
 * Connects web-chat platforms one run at a time and keeps going when the
 * window that started it closes. A platform is switched on only after its own
 * chat list was read.
 */
export function createChatConnector(operations: ConnectOperations): ChatConnector {
  const store = createSnapshotStore<ConnectState>({ running: false, platforms: {} })
  const update = (patch: Partial<ConnectState>) => { store.set({ ...store.getSnapshot(), ...patch }) }
  const setPlatform = (provider: ChatProvider, value: PlatformConnection | undefined) => {
    const platforms = { ...store.getSnapshot().platforms }
    if (value) platforms[provider] = value
    else delete platforms[provider]
    update({ platforms })
  }
  const connected = (provider: ChatProvider) => store.getSnapshot().platforms[provider]?.phase === 'connected'
  let wanted = new Set<ChatProvider>()
  let ready = false
  let probing = false

  const prepare = async (): Promise<ConnectState['problem']> => {
    const stage = (value: SetupStage) => { update({ stage: value }) }
    try { return connectProblem(await operations.setup(stage)) } catch (error) {
      let health: Health | undefined
      try { health = await operations.probe() } catch { /* The first error says more. */ }
      return connectProblem(health, message(error)) ?? { kind: 'setup', error: message(error) }
    }
  }
  const readLists = async (providers: ChatProvider[]) => {
    const settled = new Map<ChatProvider, Promise<void>>()
    const settle = (provider: ChatProvider, run: () => Promise<void> | void) => {
      if (!settled.has(provider)) settled.set(provider, Promise.resolve(run()))
    }
    const progress = (status: SyncStatus) => {
      for (const row of status.providerProgress) {
        if (!providers.includes(row.provider)) continue
        if (row.phase === 'complete' || row.phase === 'partial') settle(row.provider, async () => {
          try { await operations.enable(row.provider); setPlatform(row.provider, { phase: 'connected' }) }
          catch (error) { setPlatform(row.provider, { phase: 'failed', error: message(error) }) }
        })
        else if (row.phase === 'failed' || row.phase === 'cancelled') settle(row.provider, () => {
          // The bridge itself may have gone away; look at it again before the next attempt.
          if (!row.signedOut) ready = false
          setPlatform(row.provider, { phase: row.signedOut ? 'signed-out' : 'failed', ...(row.error ? { error: row.error } : {}) })
        })
      }
    }
    let lost: string | undefined
    try {
      const outcome = await operations.sync(providers, progress)
      if (outcome) progress(outcome)
      lost = outcome?.error
    } catch (error) { lost = message(error) }
    for (const provider of providers) settle(provider, () => {
      ready = false
      setPlatform(provider, { phase: 'failed', ...(lost ? { error: lost } : {}) })
    })
    await Promise.all(settled.values())
  }
  const connect = async (providers: readonly ChatProvider[]): Promise<void> => {
    const { running } = store.getSnapshot()
    const added = providers.filter(provider => !connected(provider))
    if (running) added.forEach(provider => wanted.add(provider))
    else wanted = new Set(added)
    if (added.length === 0) return
    added.forEach(provider => { setPlatform(provider, { phase: 'waiting' }) })
    if (running) return
    update({ running: true, problem: undefined })
    try {
      while (wanted.size > 0) {
        if (!ready) {
          const problem = await prepare()
          update({ stage: undefined })
          if (problem) {
            wanted.forEach(provider => { setPlatform(provider, undefined) })
            wanted.clear()
            update({ problem })
            return
          }
          ready = true
        }
        const batch = [...wanted]
        wanted.clear()
        batch.forEach(provider => { setPlatform(provider, { phase: 'reading' }) })
        const readable: ChatProvider[] = []
        for (const provider of batch) {
          if (!ACCOUNT_FIRST.has(provider)) { readable.push(provider); continue }
          try { await operations.signIn(provider); readable.push(provider) }
          catch (error) { setPlatform(provider, { phase: 'signed-out', error: message(error) }) }
        }
        if (readable.length > 0) await readLists(readable)
      }
    } finally { update({ running: false, stage: undefined }) }
  }
  return {
    getSnapshot: () => store.getSnapshot(),
    subscribe: listener => store.subscribe(listener),
    connect,
    async recheck(providers) {
      if (probing || store.getSnapshot().running || store.getSnapshot().problem?.kind !== 'extension') return
      probing = true
      try {
        const health = await operations.probe()
        if (health?.extensionConnected && store.getSnapshot().problem?.kind === 'extension') void connect(providers)
      } catch { /* The user can still press the button. */ }
      finally { probing = false }
    },
  }
}

function message(error: unknown): string { return error instanceof Error ? error.message : String(error) }
