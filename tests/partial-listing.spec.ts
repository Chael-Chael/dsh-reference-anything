import { runInNewContext } from 'node:vm'
import { afterAll, describe, expect, it } from 'vitest'
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { OpenCliRunner } from '../src/opencli.ts'
import { ConversationStore, type ProviderConversationRow, type ProviderTurnRow } from '../src/store/store.ts'
import { syncStateRecordSchema } from '../src/store/spec.ts'
import type { ChatProvider, ConversationRecord, referenceAnythingDomainSpec, SettingsRecord } from '../src/store/spec.ts'
import { ConversationSyncManager, type SyncJobStatus, type SyncMode } from '../src/sync/index.ts'
import { ALL_LOCAL_AGENTS } from '../src/wire.ts'
import '../opencli-plugin/chatgpt.js'
import '../opencli-plugin/claude.js'
import '../opencli-plugin/deepseek.js'
import '../opencli-plugin/gemini.js'
import '../opencli-plugin/grok.js'
import '../opencli-plugin/kimi.js'

/**
 * A listing that is not known to be whole must never retire a chat.
 *
 * These run the shipped page scripts through the shipped `sync-index` and
 * `history-all` commands, the real row parsing, the real sync and the real
 * store. Only the browser tab and the provider's HTTP answers are faked.
 */

type Command = { func(page: unknown, kwargs: Record<string, unknown>): Promise<Record<string, unknown>[]> }
const registry = (globalThis as typeof globalThis & { __opencli_registry__?: Map<string, Command> }).__opencli_registry__!
const ADAPTERS = ['chatgpt', 'claude', 'deepseek', 'gemini', 'grok', 'kimi'] as const
type Adapter = typeof ADAPTERS[number]

afterAll(() => {
  for (const provider of ADAPTERS) {
    for (const command of ['whoami', 'sync-index', 'history-all', 'detail', 'attachment']) registry.delete(`dsh-${provider}/${command}`)
  }
})

interface Reply { status: number; body: unknown }
interface Site {
  link: string
  /** Largest number of pages the script asks for. */
  cap: number
  isListing(url: string): boolean
  page(ids: readonly string[], next: string): unknown
  malformed: unknown
}
const json = (body: unknown): Reply => ({ status: 200, body })
const FULL = 100
/** Offset-paged sites stop at a short page, so a page with a successor is padded to full size. */
const padded = (ids: readonly string[], next: string): string[] =>
  next ? Array.from({ length: FULL }, (_, index) => ids[index] ?? `filler-${String(index)}`) : [...ids]
const geminiReply = (payload: unknown): string => `)]}'\n${JSON.stringify([['wrb.fr', 'MaZiqc', JSON.stringify(payload)]])}`

const SITES: Record<Adapter, Site> = {
  chatgpt: { link: '/c/', cap: 200, isListing: url => url.startsWith('/backend-api/conversations'), malformed: { detail: 'busy' },
    page: (ids, next) => ({ items: padded(ids, next).map(id => ({ id, title: id, update_time: '2026-08-17T00:00:00Z' })) }) },
  claude: { link: '/chat/', cap: 500, isListing: url => url.includes('/chat_conversations'), malformed: { detail: 'busy' },
    page: (ids, next) => padded(ids, next).map(id => ({ uuid: id, name: id, updated_at: '2026-08-17T00:00:00Z' })) },
  deepseek: { link: '/a/chat/s/', cap: 500, isListing: url => url.includes('fetch_page'), malformed: { detail: 'busy' },
    page: (ids, next) => ({ data: { biz_data: { has_more: next !== '',
      chat_sessions: ids.map(id => ({ id, title: id, updated_at: 1_786_000_000 - Number(next || 0) })) } } }) },
  gemini: { link: '/app/', cap: 200, isListing: url => url.includes('batchexecute'), malformed: 'not an rpc reply',
    page: (ids, next) => geminiReply([ids.map(id => [`c_${id}`, id, null, null, null, [1_786_000_000]]), next]) },
  grok: { link: '/c/', cap: 200, isListing: url => url.startsWith('/rest/app-chat/conversations'), malformed: { error: 'busy' },
    page: (ids, next) => ({ conversations: ids.map(id => ({ conversationId: id, title: id, modifyTime: '' })), nextPageToken: next }) },
  kimi: { link: '/chat/', cap: 500, isListing: url => url === '/api/chat/list', malformed: { detail: 'busy' },
    page: (ids, next) => ({ items: padded(ids, next).map(id => ({ id, name: id, updated_at: '2026-08-17T00:00:00Z' })) }) },
}

/** One browser tab on the provider's site; `listing` answers the nth listing request. */
function tab(provider: Adapter, listing: (index: number) => Reply, sidebar: readonly string[]) {
  let requests = 0
  const site = SITES[provider]
  const origin = `https://${provider}.test`
  const links = sidebar.map(id => ({ href: `${origin}${site.link}${id}`, textContent: id, innerText: id }))
  const answer = (url: string): Reply => {
    if (site.isListing(url)) return listing(requests++)
    if (url === '/api/organizations') return json([{ uuid: 'org' }])
    return json({ id: 'user', email_address: 'user', accessToken: 'token', user: { id: 'user' } })
  }
  const globals = {
    URL, URLSearchParams, location: { origin, pathname: '/' }, performance: { getEntriesByType: () => [] },
    window: { __WIZ_global_data: { SNlM0e: 'token', oPEP7c: 'user' } }, localStorage: { getItem: () => null },
    document: { scripts: [], querySelectorAll: () => links },
    fetch: async (url: string) => {
      const { status, body } = answer(url)
      return { ok: status === 200, status, headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => structuredClone(body), text: async () => typeof body === 'string' ? body : JSON.stringify(body) }
    },
  }
  return { goto: async () => {}, closeTab: async () => {}, evaluate: async (source: string) => await runInNewContext(source, globals) as string }
}

/** The production runner with the OpenCLI process replaced by an in-process call to the adapter. */
function runnerFor(provider: Adapter, listing: (index: number) => Reply, sidebar: readonly string[]): OpenCliRunner {
  const runner = new OpenCliRunner()
  Object.assign(runner, {
    health: async () => ({ extensionCompatible: true }),
    json: async (site: string, operation: string) =>
      JSON.parse(JSON.stringify(await registry.get(`${site}/${operation}`)!.func(tab(provider, listing, sidebar), {}))) as unknown,
  })
  return runner
}

class Table<V> implements KvTable<string, V> {
  data = new Map<string, V>()
  get(key: string) { return this.data.get(key) }
  entries() { return new Map(this.data).entries() }
  keys() { return new Map(this.data).keys() }
  get size() { return this.data.size }
  async put(key: string, value: V) { this.data.set(key, value) }
  async delete(key: string) { return this.data.delete(key) }
  async update(key: string, fn: (value: V) => V) { const value = fn(this.data.get(key)!); this.data.set(key, value); return value }
}

function store(historyMode: SettingsRecord['historyMode'] = 'metadata-only') {
  const tables = new Map<string, Table<never>>()
  let settings: SettingsRecord = {
    opencliPath: 'opencli', profile: '', cloudDriveDownloadDirectory: '', detailConcurrency: 4, autoSync: false, syncOnStartup: false,
    autoSyncMinutes: 60, historyMode, syncHistoryDays: null, enabledProviders: [...ADAPTERS], enabledAgents: [...ALL_LOCAL_AGENTS],
    includeThinking: false, inputRenderMode: 'pill',
  }
  return new ConversationStore({
    name: 'reference_anything',
    global: { get: () => settings, set: async (value: SettingsRecord) => { settings = value } },
    table(name: string) { let table = tables.get(name); if (!table) { table = new Table(); tables.set(name, table) } return table },
    async close() {},
  } as unknown as Domain<typeof referenceAnythingDomainSpec>)
}

const row = (provider: ChatProvider, id: string, patch: Partial<ProviderConversationRow> = {}): ProviderConversationRow => ({
  provider, accountScope: '', id, title: id, url: `https://example.test/${id}`, createdAt: '', updatedAt: '2026-08-17T00:00:00.000Z',
  messageCount: 1, cursor: '', partial: false, ...patch,
})
const turns: ProviderTurnRow[] = [{ conversationId: 'c', ordinal: 0, messageId: '0', parentId: '', branchId: '', activeBranch: true,
  role: 'user', text: 'hello', createdAt: '', attachmentsJson: '[]', partial: false } as ProviderTurnRow]

async function sync(db: ConversationStore, runner: OpenCliRunner, provider: ChatProvider, mode: SyncMode = 'full'): Promise<SyncJobStatus> {
  const manager = new ConversationSyncManager(db, () => runner)
  const job = manager.start([provider], mode)
  for (let attempt = 0; attempt < 2000 && manager.isRunning(); attempt++) await new Promise(resolve => setTimeout(resolve, 5))
  return manager.status(job)!
}
const records = (db: ConversationStore): ConversationRecord[] => [...db.conversations.entries()].map(([, value]) => value)
const missing = (db: ConversationStore): string[] => records(db).filter(value => value.remoteMissing).map(value => value.externalId).sort()
const scopeOf = (db: ConversationStore): string => records(db)[0]!.accountScope
const listed = (rows: ProviderConversationRow[], extra: Record<string, unknown> = {}): OpenCliRunner => ({
  health: async () => ({ extensionCompatible: true }), detail: async () => turns,
  syncIndex: async () => ({ accountScope: 'scope', sinceApplied: '', rows, ...extra }),
}) as unknown as OpenCliRunner

const OLD = ['aaaaaaa1', 'aaaaaaa2', 'aaaaaaa3']
const whole = (provider: Adapter, ids: readonly string[]) => () => json(SITES[provider].page(ids, ''))

/** Nothing retired, nothing reported as complete, and the user is told why. */
function expectIncomplete(db: ConversationStore, job: SyncJobStatus): void {
  expect(missing(db)).toEqual([])
  expect(db.syncStates.get(`${job.providers[0]!}:${scopeOf(db)}`)?.lastCompleteScanAt).toBe('')
  expect(job.status).not.toBe('complete')
  expect(job.providerProgress[0]?.phase).not.toBe('complete')
  expect(job.error).toBeTruthy()
  expect(job.providerProgress[0]?.error).toBeTruthy()
}

describe.each(ADAPTERS)('%s listing', provider => {
  const site = SITES[provider]
  const failure: Reply = { status: 500, body: 'unavailable' }
  /** Mirror three chats, forgetting that the scan which found them was complete. */
  async function mirrored(): Promise<ConversationStore> {
    const db = store()
    expect((await sync(db, runnerFor(provider, whole(provider, OLD), []), provider)).status).toBe('complete')
    const key = `${provider}:${scopeOf(db)}`
    await db.syncStates.put(key, { ...db.syncStates.get(key)!, lastCompleteScanAt: '' })
    return db
  }
  const second = (reply: Reply) => (index: number) => index === 0 ? json(site.page([OLD[0]!], '1')) : reply

  it('retires unlisted chats after a complete listing', async () => {
    const db = await mirrored()
    const job = await sync(db, runnerFor(provider, whole(provider, [OLD[0]!]), []), provider)
    expect(job.status).toBe('complete')
    expect(missing(db)).toEqual([OLD[1], OLD[2]])
  })

  it.each([
    ['a later page fails and the sidebar has links', second(failure), [OLD[1]!]],
    ['a later page fails and the sidebar is not rendered', second(failure), []],
    ['a later page is malformed', second(json(site.malformed)), []],
    ['the first page fails and only the sidebar answers', () => failure, [OLD[1]!]],
    ['the first page fails and the sidebar is not rendered', () => failure, []],
    ['the first page is malformed', () => json(site.malformed), []],
    ['paging hits the page cap', (index: number) => json(site.page([OLD[0]!], String(index + 1))), []],
  ] as const)('retires nothing when %s', async (_name, listing, sidebar) => {
    const db = await mirrored()
    expectIncomplete(db, await sync(db, runnerFor(provider, listing, sidebar), provider))
  })

  it('marks the rows of an incomplete listing for direct history-all callers', async () => {
    const rows = await runnerFor(provider, second(failure), [OLD[1]!]).history(provider).catch(() => [])
    expect(rows.every(value => value.partial)).toBe(true)
  })

  it('fails instead of answering with an empty listing', async () => {
    await expect(runnerFor(provider, () => failure, []).syncIndex(provider)).rejects.toThrow()
  })

  it('does not let a sidebar link replace a chat the API already listed', async () => {
    const rows = await runnerFor(provider, second(failure), OLD).history(provider)
    expect(rows.map(value => value.id).sort()).toEqual([...new Set(rows.map(value => value.id))].sort())
    expect(rows.map(value => value.id)).toContain(OLD[0])
  })
})

describe('host guard for any provider', () => {
  async function seeded(mode?: SettingsRecord['historyMode']): Promise<ConversationStore> {
    const db = store(mode)
    for (const id of OLD) await db.putConversation(row('chatgpt', id), 'scope')
    return db
  }

  it.each([
    ['one partial row among full ones', [row('chatgpt', OLD[0]!), row('chatgpt', OLD[1]!, { partial: true })], {}],
    ['a listing flagged partial with only full rows', [row('chatgpt', OLD[0]!)], { partial: true }],
    // Adapters installed before this fix report a failed Gemini listing this way.
    ['an empty listing while chats are mirrored', [], {}],
  ])('treats %s as incomplete', async (_name, rows, extra) => {
    for (const mode of ['full', 'incremental'] as const) {
      const db = await seeded()
      const job = await sync(db, listed(rows, extra), 'chatgpt', mode)
      expectIncomplete(db, job)
      expect(job.status).toBe('partial')
      expect(db.syncStates.get('chatgpt:scope')?.error).toBe(job.providerProgress[0]?.error)
    }
  })

  it('does not let an outdated adapter retire chats', async () => {
    const db = await seeded()
    const outdated = Object.assign(listed([row('chatgpt', OLD[0]!)]), { health: async () => ({ extensionCompatible: true, adapterCompatible: false }) })
    const job = await sync(db, outdated, 'chatgpt')
    expectIncomplete(db, job)
    expect(job.error).toContain('out of date')
  })

  it('accepts an empty listing for an account with nothing mirrored', async () => {
    const db = store()
    expect((await sync(db, listed([]), 'chatgpt')).status).toBe('complete')
    expect(db.syncStates.get('chatgpt:scope')?.lastCompleteScanAt).not.toBe('')
  })

  it('keeps the last complete scan but lists in full again after an incomplete one', async () => {
    const db = await seeded()
    await sync(db, listed(OLD.map(id => row('chatgpt', id))), 'chatgpt')
    const complete = db.syncStates.get('chatgpt:scope')!.lastCompleteScanAt
    const since: string[] = []
    const next = (rows: ProviderConversationRow[], extra = {}): OpenCliRunner => Object.assign(listed(rows), {
      syncIndex: async (_provider: ChatProvider, _signal?: AbortSignal, watermark = '') => {
        since.push(watermark)
        return { accountScope: 'scope', sinceApplied: watermark, rows, ...extra }
      },
    })
    await sync(db, next([row('chatgpt', OLD[0]!, { partial: true })]), 'chatgpt', 'incremental')
    expect(db.syncStates.get('chatgpt:scope')!.lastCompleteScanAt).toBe(complete)
    await sync(db, next(OLD.map(id => row('chatgpt', id))), 'chatgpt', 'incremental')
    await sync(db, next([]), 'chatgpt', 'incremental')
    expect(since[0]).not.toBe('')
    expect(since[1]).toBe('')
    expect(since[2]).not.toBe('')
  })
})

describe('chats an earlier version wrongly marked missing', () => {
  async function wronglyMarked(mode: SettingsRecord['historyMode']): Promise<ConversationStore> {
    const db = store(mode)
    for (const id of OLD) {
      const key = await db.putConversation(row('chatgpt', id), 'scope')
      if (mode === 'offline-mirror') await db.commitRevision(key, turns, row('chatgpt', id))
    }
    await db.markRemoteMissing('chatgpt', 'scope', new Set([OLD[0]!]))
    expect(missing(db)).toEqual([OLD[1], OLD[2]])
    return db
  }

  it.each(['metadata-only', 'offline-mirror'] as const)('come back with the next complete listing (%s)', async mode => {
    for (const syncMode of ['full', 'incremental'] as const) {
      const db = await wronglyMarked(mode)
      const job = await sync(db, listed(OLD.map(id => row('chatgpt', id))), 'chatgpt', syncMode)
      expect(job.status).toBe('complete')
      expect(missing(db)).toEqual([])
      expect(await db.removeRemoteMissing()).toBe(0)
      expect(records(db)).toHaveLength(3)
    }
  })

  it('come back even when their transcript cannot be fetched', async () => {
    const db = await wronglyMarked('offline-mirror')
    const runner = Object.assign(listed(OLD.map(id => row('chatgpt', id))), { detail: async () => { throw new Error('unreadable') } })
    await sync(db, runner, 'chatgpt')
    expect(missing(db)).toEqual([])
  })

  it('come back from an incomplete listing only if it lists them', async () => {
    const db = await wronglyMarked('metadata-only')
    await sync(db, listed([row('chatgpt', OLD[1]!, { partial: true })]), 'chatgpt')
    expect(missing(db)).toEqual([OLD[2]])
  })
})

describe('deleting chats marked missing', () => {
  type Mark = { provider?: ChatProvider; scope?: string; ids?: readonly string[]; listed?: readonly string[] }
  /** What a version before the fix left behind: a "complete" scan, and marks on every chat it did not list. */
  async function markedBefore(db: ConversationStore, { provider = 'chatgpt', scope = 'scope', ids = OLD, listed: kept = [] }: Mark = {}): Promise<void> {
    for (const id of ids) await db.commitRevision(await db.putConversation(row(provider, id), scope), turns, row(provider, id))
    await db.markRemoteMissing(provider, scope, new Set(kept))
    const at = new Date().toISOString()
    await db.syncStates.put(`${provider}:${scope}`, {
      provider, profile: '', accountScope: scope, cursor: '', status: 'idle', lastSyncAt: at, lastCompleteScanAt: at,
      error: '', completed: 1, total: 1, consecutiveFailures: 0, nextEligibleAt: '',
    })
  }
  const answer = (ids: readonly string[], provider: ChatProvider = 'chatgpt', scope = 'scope', extra: Record<string, unknown> = {}): OpenCliRunner =>
    listed(ids.map(id => row(provider, id)), { accountScope: scope, ...extra })
  const chats = (db: ConversationStore, provider: ChatProvider = 'chatgpt', scope = 'scope'): string[] =>
    records(db).filter(value => value.provider === provider && value.accountScope === scope).map(value => value.externalId).sort()

  it('loses nothing while only an earlier version vouches for the marks', async () => {
    const db = store('offline-mirror')
    await markedBefore(db, { listed: [OLD[0]!] })
    expect(await db.removeRemoteMissing()).toBe(0)
    expect(chats(db)).toEqual(OLD)
    expect(db.revisions.size).toBe(3)
    expect(db.storageStats().remoteMissing).toBe(2)
  })

  it.each([
    ['fails', Object.assign(listed([]), { syncIndex: async () => { throw new Error('offline') } })],
    ['is partial', answer([OLD[0]!], 'chatgpt', 'scope', { partial: true })],
    ['stops at a watermark', answer([OLD[0]!], 'chatgpt', 'scope', { sinceApplied: '2026-08-01T00:00:00.000Z' })],
    ['covers recent chats only', answer([OLD[0]!], 'chatgpt', 'scope', { listingComplete: false })],
    ['belongs to another account', answer(OLD, 'chatgpt', 'other')],
  ])('still loses nothing after a listing that %s', async (_name, runner) => {
    const db = store()
    await markedBefore(db, { listed: [OLD[0]!] })
    await sync(db, runner, 'chatgpt')
    expect(await db.removeRemoteMissing()).toBe(0)
    expect(chats(db)).toEqual(OLD)
  })

  it('does not take an empty listing as proof when every chat was marked', async () => {
    const db = store()
    await markedBefore(db)
    const job = await sync(db, answer([]), 'chatgpt')
    expect(job.status).toBe('partial')
    expect(await db.removeRemoteMissing()).toBe(0)
    expect(chats(db)).toEqual(OLD)
  })

  it.each(['full', 'incremental'] as const)('deletes only what a complete listing leaves out (%s)', async mode => {
    const db = store()
    await markedBefore(db, { listed: [OLD[0]!] })
    expect((await sync(db, answer([OLD[0]!, OLD[1]!]), 'chatgpt', mode)).status).toBe('complete')
    expect(missing(db)).toEqual([OLD[2]])
    expect(await db.removeRemoteMissing()).toBe(1)
    expect(chats(db)).toEqual([OLD[0], OLD[1]])
    expect(db.storageStats().remoteMissing).toBe(0)
  })

  it('lists in full on the first incremental sync after the update, then incrementally again', async () => {
    const db = store()
    await markedBefore(db)
    const since: string[] = []
    const runner = Object.assign(answer(OLD), {
      syncIndex: async (_provider: ChatProvider, _signal?: AbortSignal, watermark = '') => {
        since.push(watermark)
        return { accountScope: 'scope', sinceApplied: watermark, rows: OLD.map(id => row('chatgpt', id)) }
      },
    })
    for (let pass = 0; pass < 2; pass++) await sync(db, runner, 'chatgpt', 'incremental')
    expect(since[0]).toBe('')
    expect(since[1]).not.toBe('')
  })

  it('trusts a complete listing even when transcripts fail to load', async () => {
    const db = store('offline-mirror')
    await markedBefore(db)
    await sync(db, Object.assign(answer([OLD[0]!]), { detail: async () => { throw new Error('unreadable') } }), 'chatgpt')
    expect(missing(db)).toEqual([OLD[1], OLD[2]])
    expect(await db.removeRemoteMissing()).toBe(2)
    expect(chats(db)).toEqual([OLD[0]])
  })

  it('unmarks listed chats that the history limit keeps out of the sync', async () => {
    const db = store()
    await markedBefore(db)
    await db.setSettings({ ...db.settings, syncHistoryDays: 36_500 })
    const old = OLD.map(id => row('chatgpt', id, { updatedAt: '1900-01-01T00:00:00.000Z' }))
    await sync(db, listed(old), 'chatgpt')
    expect(missing(db)).toEqual([])
  })

  it('keeps trusting an account through later partial and failed syncs', async () => {
    const db = store()
    await markedBefore(db)
    await sync(db, answer([OLD[0]!]), 'chatgpt')
    await sync(db, answer([OLD[0]!], 'chatgpt', 'scope', { partial: true }), 'chatgpt')
    await sync(db, answer([OLD[0]!]), 'chatgpt', 'incremental')
    expect(await db.removeRemoteMissing()).toBe(2)
    expect(chats(db)).toEqual([OLD[0]])
  })

  it('decides for each account of each provider on its own', async () => {
    const db = store()
    await markedBefore(db, { scope: 'mine' })
    await markedBefore(db, { scope: 'work' })
    await markedBefore(db, { provider: 'claude', scope: 'mine' })
    await markedBefore(db, { provider: 'claude', scope: 'work' })
    await sync(db, answer([OLD[0]!], 'chatgpt', 'mine'), 'chatgpt')
    await sync(db, answer([OLD[0]!, OLD[1]!], 'claude', 'work'), 'claude')
    expect(db.storageStats().remoteMissing).toBe(2 + 3 + 3 + 1)
    expect(await db.removeRemoteMissing()).toBe(3)
    expect(chats(db, 'chatgpt', 'mine')).toEqual([OLD[0]])
    expect(chats(db, 'chatgpt', 'work')).toEqual(OLD)
    expect(chats(db, 'claude', 'mine')).toEqual(OLD)
    expect(chats(db, 'claude', 'work')).toEqual([OLD[0], OLD[1]])
    // What is still marked is exactly what was held back.
    expect(db.storageStats().remoteMissing).toBe(6)
  })

  it('stops trusting an account once an earlier version has synced it again', async () => {
    const db = store()
    await markedBefore(db)
    await sync(db, answer([OLD[0]!]), 'chatgpt')
    // The earlier schema drops the field it does not know, and its sync writes that record back.
    const earlier = syncStateRecordSchema.omit({ marksVerifiedAt: true })
    const saved = JSON.parse(JSON.stringify(db.syncStates.get('chatgpt:scope'))) as Record<string, unknown>
    expect(saved.marksVerifiedAt).toBeTruthy()
    const { marksVerifiedAt: _field, ...known } = saved
    expect(earlier.parse(saved)).toEqual(known)
    await db.syncStates.put('chatgpt:scope', earlier.parse(saved))
    expect(await db.removeRemoteMissing()).toBe(0)
  })

  it('loads the state an earlier version stored without changing it', () => {
    const stored = { provider: 'chatgpt', profile: '', accountScope: 'scope', cursor: '', status: 'idle', lastSyncAt: '2026-08-18T00:00:00.000Z',
      lastCompleteScanAt: '2026-08-18T00:00:00.000Z', error: '', completed: 1, total: 1, consecutiveFailures: 0, nextEligibleAt: '' }
    expect(syncStateRecordSchema.parse(stored)).toEqual(stored)
    const { consecutiveFailures: _failures, nextEligibleAt: _eligible, ...oldest } = stored
    expect(syncStateRecordSchema.parse(oldest)).toEqual(stored)
  })
})
