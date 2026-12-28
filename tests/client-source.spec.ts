import { localLocatorId } from '../src/local-locator.ts'
import { describe, expect, it, vi } from 'vitest'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { en } from '../src/client/locale.ts'
import {
  AGENT_SOURCE, CONVERSATION_SOURCE, DRIVE_SOURCE, FILE_SOURCE, PLUGIN_SOURCE, agentReferenceUri, conversationReferenceUri, createCloudDriveSource,
  createCommandSource, createConversationSource, createFileSource, createLocalAgentSource, createPluginSource, createSearchDebounce,
  createSessionSource, createSkillSource, driveMenuIconKind, driveReferenceUri,
  describeRow, disambiguate, parseQuery, scopedQuery, workspaceIconKind,
  type PickerSourceOptions,
} from '../src/client/source.ts'
import { AGENT_ICON_MARKER, DRIVE_ICON_MARKER, LOCAL_AGENT_ICON_MARKER, PICKER_ICON_MARKER } from '../src/client/provider-icons.tsx'
import type { PickerMenuUpdate } from '../src/client/menu-update.ts'
import type { InputTriggerCandidate } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { AgentCandidate, DriveCandidate, SearchResult, Health } from '../src/client/remote.ts'
import { REFERENCE_ANYTHING_INVOCATIONS } from '../src/contract.ts'
import { decodeReferenceUri } from '../src/uri.ts'

const options = (overrides: Partial<PickerSourceOptions> = {}): PickerSourceOptions => ({
  order: 30, limit: 6, maxCandidates: 50, displayMode: 'collapse', ...overrides,
})
const session = { sessionId: 'session-1' as never }
const request = (query = '', quoted = false) => ({
  query, quoted, position: 'inline' as const, drilled: false, signal: new AbortController().signal,
})

it('opens file pills with official session addresses, preserving outside-workspace paths', () => {
  const openResource = vi.fn()
  const sessions = { list: { getSnapshot: () => ({ byId: { [session.sessionId]: { cwd: 'D:\\repo' } } }) } } as unknown as Pick<ISessions, 'list'>
  const source = createFileSource(async () => [], undefined, undefined, { sessions, openResource })
  for (const [ref, path] of [
    ['@"D:\\repo\\docs\\a #?.md"', 'docs/a%20%23%3F.md'],
    ['@D:/repository/a.md', 'D:/repository/a.md'],
    ['@"./docs/a b.md"', 'docs/a%20b.md'],
    ['@/tmp/a.md', '/tmp/a.md'],
  ]) {
    expect(source.openReference!(session, { ref: ref!, appearance: 'file' })).toBe(true)
    expect(openResource).toHaveBeenLastCalledWith(`dsh-resource://file/session/${session.sessionId}/${path}`)
  }
  expect(source.openReference!(session, { ref: '@docs/', appearance: 'folder' })).toBe(false)
  expect(openResource).toHaveBeenCalledTimes(4)
})
const pick = (candidate: InputTriggerCandidate) => ({
  candidate, session, position: 'inline' as const, via: 'menu' as const, action: 'pick' as const,
  span: { start: 0, end: 1, draftRev: 1 },
})

describe('native @ sources', () => {
  it('uses the canonical opaque dsh-ref URI accepted by the host', () => {
    const uri = conversationReferenceUri('chatgpt\0scope\0conversation-1')
    expect(uri).toMatch(/^dsh-ref:[A-Za-z0-9_-]+$/)
    expect(decodeReferenceUri(uri)).toEqual({ source: 'web-chat', id: 'chatgpt\0scope\0conversation-1' })
  })

  it('parses provider and source scopes consistently', () => {
    expect(parseQuery('gpt:cache')).toEqual({ provider: 'chatgpt', query: 'cache' })
    expect(parseQuery('ds/cache')).toEqual({ provider: 'deepseek', query: 'cache' })
    expect(parseQuery('cache design')).toEqual({ query: 'cache design' })
    expect(scopedQuery('command', 'commands')).toBe('command')
    expect(scopedQuery('commands', 'commands')).toBe('commands')
    expect(scopedQuery('skill:creator', 'skills')).toBe('creator')
    expect(scopedQuery('opencode：probe', 'agents')).toBe('probe')
    expect(scopedQuery('session:today', 'sessions')).toBe('today')
    expect(scopedQuery('chat', 'conversations')).toBe('chat')
    expect(scopedQuery('plugin', 'plugins')).toBe('plugin')
    expect(scopedQuery('plugins', 'plugins')).toBe('plugins')
    expect(scopedQuery('plugin:git', 'plugins')).toBe('git')
    expect(scopedQuery('folders', 'plugins')).toBe('folders')
    expect(scopedQuery('folders:src', 'files')).toBe('src')
    expect(scopedQuery('folder:src', 'files')).toBe('folder:src')
    expect(scopedQuery('本地插件', 'plugins')).toBe('本地插件')
  })

  it('describes result provenance and disambiguates duplicate menu names', () => {
    const row = searchRow({ matchedVia: 'content', snippet: '…used pgvector for…' })
    expect(describeRow(row)).toContain('ChatGPT · ')
    expect(describeRow(row)).toContain('…used pgvector for…')
    const names = disambiguate([{ name: 'New chat' }, { name: 'New chat (2)' }, { name: 'New chat' }])
    expect(names.map(item => item.name)).toEqual(['New chat', 'New chat (2)', 'New chat (3)'])
  })

  it('keeps sync as a pinned first candidate on empty query and hides it while filtering', async () => {
    const sync = vi.fn()
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const source = createConversationSource(async () => [searchRow()], undefined, options({ updateMenu }), {
      sync, status: () => undefined, lastSyncedAt: () => undefined, lastSourceResult: () => undefined,
    })
    const open = await source.candidates(session, request())
    expect(open.map(row => row.name)).toEqual(['Sync all now', 'Cache design notes'])
    expect(open[0]?.icon).toBe(PICKER_ICON_MARKER.refresh)
    expect(source.onPick(pick(open[0]!))).toBe('handled')
    expect(sync).toHaveBeenCalledOnce()
    expect(updateMenu).toHaveBeenCalledWith(expect.objectContaining({
      source: CONVERSATION_SOURCE, query: '', reopen: true, anchor: 'first',
    }))
    const filtered = await source.candidates(session, request('cache'))
    expect(filtered.map(row => row.name)).toEqual(['Cache design notes'])
    const providerScoped = await source.candidates(session, request('chatgpt'))
    expect(providerScoped.map(row => row.name)).toEqual(['Cache design notes'])
  })

  it('updates service readiness without losing the sync action', async () => {
    let health: Health | undefined
    let check: { pending: boolean; error?: string } = { pending: false }
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const source = createConversationSource(async () => [], undefined, options({ updateMenu }), {
      sync: vi.fn(), status: () => undefined, lastSyncedAt: () => undefined,
      lastSourceResult: () => undefined, health: () => health, healthCheck: () => check,
    })
    expect((await source.candidates(session, request()))[0]?.name).toContain('Service status unknown')
    const unknown = (await source.candidates(session, request()))[0]!
    expect(unknown.name).not.toContain('Check Settings')
    expect(unknown.description).toContain('Check Settings')
    check = { pending: true }
    const checking = (await source.candidates(session, request()))[0]!
    expect(checking.name).toContain('Checking service')
    expect(checking.description).not.toContain('Check Settings')
    check = { pending: false, error: 'Request timed out' }
    const failed = (await source.candidates(session, request()))[0]!
    expect(failed.name).toContain('Service check failed')
    expect(failed.description).toBe('Check Settings · Request timed out')
    check = { pending: false }
    health = { version: '1.8.6', extensionVersion: '1.8.6', daemon: '', pluginInstalled: true, daemonRunning: true,
      extensionConnected: true, extensionState: 'connected', opencliCompatible: true,
      daemonStale: false, connectivityOk: false, connectivityChecked: false,
      adapterCommandsReady: true, adapterCompatible: true, updateAvailable: false }
    expect((await source.candidates(session, request()))[0]?.name).toContain('Connection unverified')
    health = { ...health, connectivityChecked: true, connectivityOk: true }
    expect((await source.candidates(session, request()))[0]?.name).toBe('Sync all now · ● Service ready')
    expect((await source.candidates(session, request()))[0]?.description).not.toContain('Check Settings')
    health = { ...health, extensionConnected: false }
    await source.refreshCachedMenu()
    expect(JSON.stringify(updateMenu.mock.calls.at(-1))).toContain('Service not ready')
    health = { ...health, extensionConnected: true, connectivityOk: false }
    expect((await source.candidates(session, request()))[0]?.name).toContain('Service not ready')
  })

  it('keeps dependency faults and both updates visible in the pinned sync description', async () => {
    let health: Health = { version: '1.0.0', daemon: '', pluginInstalled: true,
      daemonRunning: true, extensionConnected: true, extensionState: 'connected', opencliCompatible: true,
      daemonStale: false, connectivityOk: true, connectivityChecked: true,
      adapterCommandsReady: true, adapterCompatible: true, updateAvailable: true, latestVersion: '2.0.0',
      extensionVersion: '1.0.0', latestExtensionVersion: '2.0.0', extensionUpdateAvailable: true }
    const translate = (key: string, params?: Record<string, unknown>) => (en[key as keyof typeof en] ?? key).replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? name))
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const source = createConversationSource(async () => [searchRow()], translate, options({ limit: 0, updateMenu }), {
      sync: vi.fn(), status: () => undefined, lastSyncedAt: () => undefined, lastSourceResult: () => undefined,
      health: () => health,
    })
    const row = (await source.candidates(session, request()))[0]!
    expect(row.name).toContain('Dependency update available')
    expect(row.description).toContain('OpenCLI v1.0.0 can update to v2.0.0')
    expect(row.description).toContain('Browser extension: Connected v1.0.0; v2.0.0 is available')
    health = { ...health, version: '', versionError: 'executable missing', updateAvailable: false,
      daemonRunning: false, daemonError: 'daemon stopped', pluginInstalled: false, pluginError: 'adapter missing',
      extensionConnected: false, extensionState: 'profile-required', profileCount: 2, extensionUpdateAvailable: false }
    await source.refreshCachedMenu()
    const failed = updateMenu.mock.lastCall![0].candidates[0]!
    expect(failed.description).toContain('OpenCLI: executable missing')
    expect(failed.description).toContain('Browser Bridge: daemon stopped')
    expect(failed.description).toContain('Conversation adapter: adapter missing')
    expect(failed.description).toContain('Browser extension:')
    expect(failed.name).not.toContain('Dependency update available')
  })

  it('offers the connection steps instead of a sync that must fail', async () => {
    const translate = (key: string, params?: Record<string, unknown>) => (en[key as keyof typeof en] ?? key).replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? name))
    let missing: 'platform' | 'setup' | undefined = 'platform'
    let running = false
    const actions = { sync: vi.fn(), connect: vi.fn(), missing: () => missing, lastSyncedAt: () => undefined, lastSourceResult: () => undefined,
      status: () => running ? { jobId: 'j', status: 'running' as const, providers: [], completed: 0, total: 0, providerProgress: [] } : undefined }
    const source = createConversationSource(async () => [], translate, options(), actions)
    const rows = await source.candidates(session, request())
    expect(rows.map(row => [row.name, row.description])).toEqual([['Connect ChatGPT, Claude and other web chats', undefined]])
    expect(source.onPick(pick(rows[0]!))).toBe('handled')
    expect(actions.connect).toHaveBeenCalledOnce()
    expect(actions.sync).not.toHaveBeenCalled()
    missing = 'setup'
    expect((await source.candidates(session, request()))[0]!.name).toBe('Connect ChatGPT, Claude and other web chats')
    // A sync that is already running keeps its progress row, and a working connection its sync row.
    running = true
    expect((await source.candidates(session, request()))[0]!.name).not.toContain('Connect')
    running = false; missing = undefined
    expect(source.onPick(pick((await source.candidates(session, request()))[0]!))).toBe('handled')
    expect(actions.sync).toHaveBeenCalledOnce()
  })

  it('shows no drive row until a drive is connected', async () => {
    const rows = (connected: boolean) => createCloudDriveSource(async () => [], undefined, options({ order: 35 }), () => connected).candidates(session, request())
    expect(await rows(false)).toEqual([])
    expect(await rows(true)).toHaveLength(1)
  })

  it('shows three rows per group with an empty search and six with one, unless another number is stored', async () => {
    const rows = Array.from({ length: 9 }, (_, index) => ({ name: `skill${index}`, description: 'x' }))
    const shown = async (limit: number, query: string) => (await createSkillSource(async () => rows as never, undefined, options({ limit })).candidates(session, request(query)))
      .filter(row => row.name.startsWith('skill')).length
    expect(await shown(6, '')).toBe(3)
    expect(await shown(6, 'skill')).toBe(6)
    expect(await shown(5, '')).toBe(5)
    expect(await shown(5, 'skill')).toBe(5)
  })

  it('routes a concrete chat alias to its provider', async () => {
    const search = vi.fn(async (_query: string, _provider: string | undefined) => [searchRow()])
    const source = createConversationSource(search, undefined, options({ sourceAliasTargets: { work: 'chatgpt' }, shortcuts: { work: 'conversations' } }))
    await source.candidates(session, request('work:cache'))
    expect(search).toHaveBeenCalledWith('cache', 'chatgpt', expect.anything(), 50)
  })

  it('strips a shared shortcut even when it is also a provider name', async () => {
    const search = vi.fn(async (_query: string, _provider: string | undefined) => [searchRow()])
    const source = createConversationSource(search, undefined, options({ shortcuts: { chatgpt: ['agents', 'conversations'] } }))
    await source.candidates(session, request('chatgpt:cache'))
    expect(search).toHaveBeenCalledWith('cache', 'chatgpt', expect.anything(), 50)
  })

  it('shows live sync progress and the previous result in the pinned action', async () => {
    const running = createConversationSource(async () => [], undefined, options(), {
      sync: vi.fn(),
      status: () => ({
        jobId: 'job', status: 'running', providers: ['chatgpt'], completed: 3, total: 10,
        providerProgress: [{ provider: 'chatgpt', phase: 'syncing', completed: 3, total: 10 }],
      }),
      lastSyncedAt: () => undefined,
      lastSourceResult: () => undefined,
    })
    expect((await running.candidates(session, request()))[0]).toMatchObject({
      name: 'Sync 3/10', description: 'An external-conversation sync is already running',
    })

    const completed = createConversationSource(async () => [], undefined, options(), {
      sync: vi.fn(),
      status: () => ({
        jobId: 'job', status: 'partial', providers: ['chatgpt', 'claude'], completed: 8, total: 10,
        providerProgress: [
          { provider: 'chatgpt', phase: 'complete', completed: 8, total: 8 },
          { provider: 'claude', phase: 'failed', completed: 0, total: 2 },
        ],
      }),
      lastSyncedAt: () => '2026-08-20T06:30:00.000Z',
      lastSourceResult: () => undefined,
    })
    const result = (await completed.candidates(session, request()))[0]!
    expect(result.name).toBe('Sync again')
    expect(result.description).toContain('Successful sources 1/2')
  })

  it('hands a plain external label and native session appearance to the Composer', async () => {
    const row = searchRow({ title: 'BiWM SFT Loss 解释' })
    const source = createConversationSource(async () => [row])
    const candidate = (await source.candidates(session, request()))[0]!
    expect(candidate.icon).toBe('\uE100')
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    expect(outcome.insert).toMatchObject({
      source: CONVERSATION_SOURCE,
      label: 'ChatGPT·BiWM SFT Loss 解释',
      appearance: 'session',
    })
    expect(outcome.insert.label).not.toContain('')
    await expect(source.codec?.serialize(outcome.insert.ref, new AbortController().signal))
      .resolves.toBe(`@[ChatGPT·BiWM SFT Loss 解释](${conversationReferenceUri(row.uriId)})`)
  })

  it('does not offer conversations or sessions inside an open quoted file token', async () => {
    const conversations = createConversationSource(async () => [searchRow()])
    const sessions = createSessionSource(async () => [{
      sessionId: 'source' as never, label: 'Other', createdAt: 1, mention: '@[Other](dsh-session:abc)', sameWorkspace: false,
    }])
    await expect(conversations.candidates(session, request('path with', true))).resolves.toEqual([])
    await expect(sessions.candidates(session, request('path with', true))).resolves.toEqual([])
  })

  it('uses the official file grammar and native file insert without dsh-file', async () => {
    const source = createFileSource(async (_sessionId, query) => {
      expect(query).toBe('index')
      return [{ path: 'src/index.ts', kind: 'file' }]
    })
    const candidate = (await source.candidates(session, request('index')))[0]!
    expect(candidate.icon).toBe(PICKER_ICON_MARKER.code)
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    expect(outcome.insert).toMatchObject({
      ref: '@src/index.ts', label: 'index.ts', appearance: 'file', clipboardText: '@src/index.ts',
    })
    await expect(source.codec?.serialize(outcome.insert.ref, new AbortController().signal)).resolves.toBe('@src/index.ts')
    expect(JSON.stringify(outcome)).not.toContain('dsh-file:')
  })

  it('keeps official quoted-directory completion editable', async () => {
    const source = createFileSource(async () => [{ path: 'docs with space', kind: 'directory' }])
    const candidate = (await source.candidates(session, request('docs with', true)))[0]!
    expect(candidate.drill).toBe(true)
    expect(source.onPick({ ...pick(candidate), action: 'drill' })).toEqual({ text: '@"docs with space/', continue: true })
  })

  it('publishes native breadcrumbs after directory drill and routes ancestor picks', () => {
    const source = createFileSource(async () => [])
    const crumbs = source.header!(session, { query: 'docs/testing/', quoted: false, drilled: true })!
    expect(crumbs.map(crumb => crumb.label)).toEqual(['Workspace', 'docs', 'testing'])
    expect(crumbs.at(-1)?.current).toBe(true)
    expect(source.onPick(pick({ name: crumbs[0]!.label, value: crumbs[0]!.value }))).toEqual({ text: '@', continue: true })
    expect(source.onPick(pick({ name: crumbs[1]!.label, value: crumbs[1]!.value }))).toEqual({ text: '@docs/', continue: true })
    expect(source.header!(session, { query: 'docs/', drilled: false })).toBeUndefined()
    expect(source.header!(session, { query: 'agent:docs/', drilled: true })).toBeUndefined()
    const quoted = source.header!(session, { query: 'docs with space/testing/', quoted: true, drilled: true })!
    expect(source.onPick(pick({ name: quoted[1]!.label, value: quoted[1]!.value }))).toEqual({ text: '@"docs with space/', continue: true })
  })

  it('inserts a local directory when its settling pick is used', async () => {
    const source = createFileSource(async () => [{ path: 'docs', kind: 'directory' }])
    const candidate = (await source.candidates(session, request('docs')))[0]!
    expect(source.onPick(pick(candidate))).toMatchObject({
      insert: { source: FILE_SOURCE, ref: '@docs/', label: 'docs/', appearance: 'folder', clipboardText: '@docs/' },
    })
  })

  it('restricts file drills to files until returning to the workspace root', async () => {
    const files = createFileSource(async () => [{ path: 'docs', kind: 'directory' }])
    const load = vi.fn(async () => [])
    const others = [createCommandSource(load), createSkillSource(load), createSessionSource(load),
      createConversationSource(load), createLocalAgentSource(load), createPluginSource(load), createCloudDriveSource(load)]
    const directory = (await files.candidates(session, request()))[0]!
    files.onPick({ ...pick(directory), action: 'drill' })
    for (const source of others) {
      expect(await source.candidates(session, { ...request('docs/read'), drilled: true })).toEqual([])
    }
    expect(load).not.toHaveBeenCalled()
    const root = files.header!(session, { query: 'docs/', drilled: true })![0]!
    files.onPick(pick({ name: root.label, value: root.value }))
    await others[0]!.candidates(session, { ...request(), drilled: true })
    expect(load).toHaveBeenCalledOnce()
  })

  it('skips every unrelated loader during official file browsing and resumes at root', async () => {
    let browsing = true
    const opts = options({ fileBrowsing: () => browsing })
    const load = vi.fn(async () => [])
    const sources = [createCommandSource(load, undefined, opts), createSkillSource(load, undefined, opts),
      createSessionSource(load, undefined, opts), createConversationSource(load, undefined, opts),
      createLocalAgentSource(load, undefined, opts), createPluginSource(load, undefined, opts), createCloudDriveSource(load, undefined, opts)]
    for (const source of sources) expect(await source.candidates(session, { ...request('docs/nested/read'), drilled: true })).toEqual([])
    expect(load).not.toHaveBeenCalled()
    await sources[0]!.candidates(session, { ...request(), drilled: true })
    expect(load).toHaveBeenCalledOnce()
    browsing = false
    await sources[0]!.candidates(session, request())
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('classifies official file candidates for menu logo projection', () => {
    expect(workspaceIconKind({ path: 'assets/hero.PNG', kind: 'file' })).toBe('image')
    expect(workspaceIconKind({ path: 'src/index.ts', kind: 'file' })).toBe('code')
    expect(workspaceIconKind({ path: 'exports/report.xlsx', kind: 'file' })).toBe('spreadsheet')
    expect(workspaceIconKind({ path: 'unknown/model.bin', kind: 'file' })).toBe('file')
    expect(workspaceIconKind({ path: 'src', kind: 'directory' })).toBe('folder')
  })

  it('passes through the official canonical dsh-session mention', async () => {
    const mention = '@[项目聊天导出](dsh-session:InNvdXJjZSI)'
    const source = createSessionSource(async () => [{
      sessionId: 'source' as never, label: '项目聊天导出', cwd: 'fixture-repo', createdAt: 1, mention, sameWorkspace: true,
    }])
    const candidate = (await source.candidates(session, request()))[0]!
    expect(candidate.icon).toBe('session')
    expect(candidate.description).toBe(`fixture-repo · ${new Date(1).toLocaleString()}`)
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    expect(outcome.insert).toMatchObject({
      ref: mention, label: '项目聊天导出', appearance: 'session', clipboardText: mention,
    })
  })

  it('uses official session display titles, activity dates and direct-subagent grouping without changing mention targets', async () => {
    const rows = ['ordinary', 'child', 'other-child', 'unknown'].map(id => ({
      sessionId: id as never, label: `Title ${id}`, createdAt: 1, sameWorkspace: true,
      mention: `@[Title ${id}](dsh-session:${id})`, ...(id === 'child' ? { displayTitle: 'Researcher' } : {}),
    }))
    const listed = {
      ordinary: { updatedAt: 2000 },
      child: { updatedAt: 3000, origin: 'subagent', parentId: session.sessionId },
      'other-child': { updatedAt: 4000, origin: 'subagent', parentId: 'another-parent' },
    }
    const sessions = { list: { getSnapshot: () => ({ byId: listed }) } } as unknown as Pick<ISessions, 'list'>
    const source = createSessionSource(async () => rows, undefined, options({ limit: 10 }), sessions)
    const candidates = await source.candidates(session, request())
    expect(source.showGroupTitle).toBe(false)
    expect(candidates.map(row => row.icon)).toEqual(['session', 'session', 'session', 'session'])
    expect(candidates.map(row => [row.name, row.section])).toEqual([
      ['Researcher', 'Subagents'], ['Title ordinary', 'DSH sessions'],
      ['Title other-child', 'DSH sessions'], ['Title unknown', 'DSH sessions'],
    ])
    expect(candidates.map(row => row.description)).toEqual([3000, 2000, 4000, 1].map(time => new Date(time).toLocaleString()))
    expect(source.onPick(pick(candidates[0]!))).toMatchObject({ insert: {
      label: 'Researcher', ref: rows[1]!.mention, clipboardText: rows[1]!.mention,
    } })
    listed.child.updatedAt = 5000
    expect((await source.candidates(session, request()))[0]!.description).toBe(new Date(5000).toLocaleString())
  })

  it('hydrates cold session metadata without opening agents, hides blanks and preserves canonical mentions', async () => {
    const rows = ['cold-empty', 'cold-child'].map(id => ({ sessionId: id as never,
      label: id, displayTitle: id, mention: `@[${id}](dsh-session:${id})`, createdAt: 1, sameWorkspace: true }))
    const values: Record<string, unknown> = {}
    const sessions = { list: { getSnapshot: () => ({ byId: {
      'cold-empty': { blank: false },
      'cold-child': { blank: false, origin: 'subagent', parentId: session.sessionId },
    }, projectionsBySession: values }) }, refreshProjections: vi.fn(async (id: string) => {
      values[id] = { state: 'ready', values: { sessionListMetadata: { blank: id === 'cold-empty', lastPromptAt: 9000 },
        subagent: id === 'cold-child' ? { label: 'Cold researcher' } : null } }
    }) } as unknown as Pick<ISessions, 'list' | 'refreshProjections'>
    const source = createSessionSource(async () => rows, undefined, options({ limit: 10 }), sessions)
    const candidates = await source.candidates(session, request())
    expect(candidates.map(row => row.name)).toEqual(['Cold researcher'])
    expect(candidates[0]!.description).toBe(new Date(9000).toLocaleString())
    expect(source.onPick(pick(candidates[0]!))).toMatchObject({ insert: { ref: rows[1]!.mention } })
    await source.candidates(session, request())
    expect(sessions.refreshProjections).toHaveBeenCalledTimes(2)
  })

  it('shows the first cold sessions without waiting for the rest, then fills them in', async () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({ sessionId: `s${index}` as never,
      label: `s${index}`, displayTitle: `s${index}`, mention: `@[s${index}](dsh-session:s${index})`, createdAt: 1, sameWorkspace: true }))
    const values: Record<string, unknown> = {}
    const release: Array<() => void> = []
    const sessions = { list: { getSnapshot: () => ({ byId: { s49: { origin: 'subagent', parentId: session.sessionId } }, projectionsBySession: values }) },
      refreshProjections: vi.fn((id: string) => new Promise<void>(resolve => { release.push(() => {
        // The second row turns out blank, the 40th cannot be read at all.
        if (id !== 's40') values[id] = { state: 'ready', values: { sessionListMetadata: { blank: id === 's1' }, subagent: { label: `Title ${id}` } } }
        resolve()
      }) })) }
    const search = vi.fn(async () => rows)
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const source = createSessionSource(search, undefined, options({ limit: 6, updateMenu }), sessions as never)
    let rounds = 0
    const round = async () => { rounds++; for (const done of release.splice(0)) done(); await new Promise(resolve => setTimeout(resolve)) }
    let shown: InputTriggerCandidate[] | undefined
    void Promise.resolve(source.candidates(session, request())).then(result => { shown = [...result] })
    await new Promise(resolve => setTimeout(resolve))
    while (!shown && rounds < 50) await round()
    expect(rounds).toBe(3)
    // Children lead the group, blanks are gone and every visible title is final.
    expect(shown!.slice(0, 3).map(row => row.name)).toEqual(['s49', 's0', 's2'].map(id => `Title ${id}`))
    expect(updateMenu).not.toHaveBeenCalled()
    while (release.length) await round()
    expect(sessions.refreshProjections.mock.calls.length).toBeLessThanOrEqual(52)
    expect(updateMenu).toHaveBeenCalledOnce()
    expect(updateMenu.mock.calls[0]![0]).toMatchObject({ reopen: false })
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('formats every row date with one formatter, in the same text as before', async () => {
    const dates = Array.from({ length: 50 }, (_, index) => new Date(1_700_000_000_000 + index * 77_000_000).toISOString())
    const built = vi.spyOn(Intl, 'DateTimeFormat')
    const perRow = vi.spyOn(Date.prototype, 'toLocaleString')
    const source = createConversationSource(async () => dates.map((updatedAt, index) => searchRow({ uriId: String(index), title: `Row ${index}`, updatedAt })),
      undefined, options({ limit: 50 }))
    const candidates = await source.candidates(session, request('row'))
    expect(built.mock.calls.length).toBeLessThanOrEqual(1)
    expect(perRow).not.toHaveBeenCalled()
    built.mockRestore(); perRow.mockRestore()
    const text = new Date(dates[7]!).toLocaleString(undefined, {
      year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    })
    expect(candidates[7]!.description).toContain(text)
  })

  it('keeps Commands and Skills in @ while returning native slash text', async () => {
    const commands = createCommandSource(async () => [{ name: 'plan', description: 'Plan mode' }, { name: 'doctor', description: 'Check health' }])
    const command = (await commands.candidates(session, request('pla')))[0]!
    expect(command?.name).toBe('Plan')
    expect(command?.icon).toBe(PICKER_ICON_MARKER.plan)
    expect(commands.onPick(pick(command))).toEqual({ text: '/plan' })
    expect((await commands.candidates(session, request('doc')))[0]?.name).toBe('doctor')
    const model = (await commands.candidates(session, request('model')))[0]!
    expect(model).toMatchObject({ name: 'Model', description: 'Select the model for this conversation', icon: PICKER_ICON_MARKER.model })

    const skills = createSkillSource(async () => [{ name: 'review', description: 'Review code', modelInvocable: false }])
    const skill = (await skills.candidates(session, request('rev')))[0]!
    expect(skill).toMatchObject({ name: 'review', icon: PICKER_ICON_MARKER.skill })
    expect(skill.description).toContain('user-only')
    expect(skills.onPick(pick(skill))).toEqual({ text: '/review ' })
  })

  it('expands a collapsed source by at most five rows per click', async () => {
    const rows = Array.from({ length: 14 }, (_, index) => searchRow({ uriId: String(index), title: `Row ${index}` }))
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const source = createConversationSource(async (_query, _provider, _signal, limit) => {
      expect(limit).toBe(12)
      return rows
    }, undefined, options({ order: 77, limit: 2, maxCandidates: 12, updateMenu }))
    const candidates = await source.candidates(session, request('row'))
    expect(source.order).toBe(77)
    expect(candidates.map(row => row.name)).toEqual(['Row 0', 'Row 1', 'Show 5 more'])
    expect(source.onPick(pick(candidates.at(-1)!))).toBe('handled')
    expect(updateMenu).toHaveBeenLastCalledWith(expect.objectContaining({
      source: CONVERSATION_SOURCE, query: 'row', reopen: true, anchor: 'viewport',
    }))
    const firstPage = updateMenu.mock.calls.at(-1)![0].candidates
    expect(firstPage.map(row => row.name)).toEqual([
      'Row 0', 'Row 1', 'Row 2', 'Row 3', 'Row 4', 'Row 5', 'Row 6', 'Show 5 more', 'Collapse',
    ])
    expect(source.onPick(pick(firstPage.find(row => row.name === 'Show 5 more')!))).toBe('handled')
    expect(updateMenu).toHaveBeenLastCalledWith(expect.objectContaining({ reopen: true, anchor: 'viewport' }))
    const secondPage = updateMenu.mock.calls.at(-1)![0].candidates
    expect(secondPage.map(row => row.name)).toEqual([
      'Row 0', 'Row 1', 'Row 2', 'Row 3', 'Row 4', 'Row 5', 'Row 6',
      'Row 7', 'Row 8', 'Row 9', 'Row 10', 'Row 11', 'Collapse',
    ])
    expect(source.onPick(pick(secondPage.at(-1)!))).toBe('handled')
    expect(updateMenu).toHaveBeenLastCalledWith(expect.objectContaining({ reopen: true, anchor: 'last' }))
    await expect(source.candidates(session, request('row'))).resolves.toMatchObject([
      { name: 'Row 0' }, { name: 'Row 1' }, { name: 'Show 5 more' },
    ])
  })

  it('uses all capped rows in native-scroll mode and omits expand controls', async () => {
    const rows = Array.from({ length: 8 }, (_, index) => searchRow({ uriId: String(index), title: `Row ${index}` }))
    const source = createConversationSource(async () => rows, undefined, options({
      limit: 2, maxCandidates: 5, displayMode: 'native-scroll',
    }))
    await expect(source.candidates(session, request('row'))).resolves.toHaveLength(5)
  })

  it('declares only plugin-owned search cancellation on its Remote face', () => {
    expect(REFERENCE_ANYTHING_INVOCATIONS.find(item => item.method === 'search')?.cancellation)
      .toEqual({ parameter: 'signal' })
    expect(REFERENCE_ANYTHING_INVOCATIONS.some(item => item.method === 'workspaceSearch')).toBe(false)
    expect(REFERENCE_ANYTHING_INVOCATIONS.some(item => item.method === 'sessionSearch')).toBe(false)
    expect(REFERENCE_ANYTHING_INVOCATIONS.find(item => item.method === 'agentSearch')?.cancellation)
      .toEqual({ parameter: 'signal' })
  })
})

describe('local agent conversations', () => {
  const agentRow = (over: Partial<AgentCandidate> = {}): AgentCandidate => ({
    id: localLocatorId({source:'codex',path:'C:/history/rollout-a.jsonl',sessionId:'sample'}), kind: 'codex', label: 'Refactor the scan probe',
    provider: 'Codex', updatedAt: Date.UTC(2026, 7, 17), ...over,
  })

  it('carries readable local locator fields in the composer transport', () => {
    const id=localLocatorId({source:'claude',path:'C:/project-a/session.jsonl',sessionId:'sample'})
    const uri=agentReferenceUri(id)
    expect(uri).toMatch(/^dsh-local:/)
    expect(uri).toContain('source=claude')
    expect(decodeReferenceUri(uri)).toEqual({source:'local-agent',id})
  })

  it('routes hyphenated agent spellings here while bare provider names keep meaning the browser chat', () => {
    expect(scopedQuery('agent', 'agents')).toBe('agent')
    expect(scopedQuery('agents', 'agents')).toBe('agents')
    expect(scopedQuery('codex:probe', 'agents')).toBe('probe')
    expect(scopedQuery('codex:probe', 'agents', undefined, { codex: 'agents' })).toBe('probe')
    expect(scopedQuery('claude-code:probe', 'agents')).toBe('probe')
    expect(scopedQuery('codex:probe', 'conversations')).toBeUndefined()
    // The near-collision that makes this group risky: `claude` and `gemini`
    // were already taken by External conversations and must stay taken.
    expect(scopedQuery('claude:probe', 'conversations')).toBe('claude:probe')
    expect(scopedQuery('claude:probe', 'agents')).toBe('claude:probe')
    expect(scopedQuery('gemini:probe', 'agents')).toBe('gemini:probe')
    expect(scopedQuery('gemini-cli:probe', 'agents')).toBe('probe')
    expect(scopedQuery('grok:probe', 'conversations')).toBe('grok:probe')
    expect(scopedQuery('grok:probe', 'agents')).toBe('grok:probe')
    expect(scopedQuery('grokbuild:probe', 'agents')).toBe('probe')
    expect(scopedQuery('kimi:probe', 'conversations')).toBe('kimi:probe')
    expect(scopedQuery('kimi:probe', 'agents')).toBe('kimi:probe')
    expect(scopedQuery('kimi-cli:probe', 'agents')).toBe('probe')
    expect(scopedQuery('本地对话', 'agents')).toBe('本地对话')
  })

  it('shows cached agent rows during refresh and discards a refresh after changing query', async () => {
    let finish!: (rows: readonly AgentCandidate[]) => void
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const search = vi.fn().mockResolvedValueOnce([agentRow({ label: 'Old' })])
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce([agentRow({ label: 'Other' })])
    const source = createLocalAgentSource(search, undefined, options({ updateMenu }))
    expect((await source.candidates(session, request('agents:')))[0]?.name).toBe('Old')
    expect((await source.candidates(session, request('agents:')))[0]?.name).toBe('Old')
    expect((await source.candidates(session, request('agents:other')))[0]?.name).toBe('Other')
    finish([agentRow({ label: 'Late' })])
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(updateMenu).not.toHaveBeenCalled()
  })

  it('filters a concrete agent alias to its configured kind', async () => {
    const search = vi.fn(async () => [
      agentRow({ id: 'claude-code:a', kind: 'claude-code', label: 'A' }),
      agentRow({ id: 'codex:b', kind: 'codex', label: 'B' }),
    ])
    const source = createLocalAgentSource(search, undefined, options({ sourceAliasTargets: { work: 'codex' }, shortcuts: { work: 'agents' } }))
    const rows = await source.candidates(session, request('work:query'))
    expect(rows.map(row => row.name)).toEqual(['B'])
    expect(search).toHaveBeenCalledWith(session.sessionId, 'query', expect.anything(), expect.any(Number), 'codex')
  })

  it('gives every format whose name is not already taken a prefix of its own', () => {
    for (const prefix of ['cursor', 'qoder', 'reasonix', 'openclaw', 'hermes', 'pi', 'opencode', 'mimocode', 'zcode']) {
      expect(scopedQuery(`${prefix}:probe`, 'agents')).toBe('probe')
      expect(scopedQuery(`${prefix}:probe`, 'files')).toBeUndefined()
    }
  })

  it('names the writing agent on the row and numbers transcripts that share a title', async () => {
    const source = createLocalAgentSource(async () => [
      agentRow(),
      agentRow({ id: 'codex:2026/08/rollout-b.jsonl' }),
      agentRow({ id: 'claude-code:p/x.jsonl', label: '', provider: 'Claude Code', updatedAt: undefined }),
    ], undefined, options({ order: 25 }))
    const candidates = await source.candidates(session, request('agents'))
    expect(source.name).toBe(AGENT_SOURCE)
    expect(candidates.map(row => row.name)).toEqual(['Refactor the scan probe', 'Refactor the scan probe (2)', 'Untitled'])
    expect(candidates[0]?.icon).toBe(LOCAL_AGENT_ICON_MARKER.codex)
    expect(candidates[0]?.description).toContain('Codex')
    // A transcript whose mtime the host could not report still gets a row; the
    // date is the only part that goes missing.
    expect(candidates[2]?.description).toBe('Claude Code')
  })

  it('inserts a native session chip while serializing the canonical mention on send', async () => {
    const row = agentRow()
    const source = createLocalAgentSource(async () => [row], undefined, options({ order: 25 }))
    const candidate = (await source.candidates(session, request()))[0]!
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    expect(outcome.insert).toMatchObject({
      source: AGENT_SOURCE, label: 'Codex·Refactor the scan probe', appearance: 'session',
    })
    // The separator stays adjacent, and the marker stays out of the label, so
    // the user-bubble renderer does not re-project `Codex` as a pill of its own.
    expect(outcome.insert.label).not.toContain(AGENT_ICON_MARKER)
    await expect(source.codec?.serialize(outcome.insert.ref, new AbortController().signal))
      .resolves.toBe(`@[Codex·Refactor the scan probe](${agentReferenceUri(row.id)})`)
    expect(source.codec?.clipboardText(outcome.insert.ref)).toBe(`@[Codex·Refactor the scan probe](${agentReferenceUri(row.id)})`)
  })

  it('offers import-and-continue beside the read-only reference', async () => {
    const imported = vi.fn(async () => undefined)
    const source = createLocalAgentSource(async () => [agentRow()], undefined, options({ order: 25 }), imported)
    const candidate = (await source.candidates(session, request()))[0]!
    expect(candidate.drill).toBe(true)
    const drilled = source.onPick({ ...pick(candidate), action: 'drill' })
    expect(drilled).toEqual({ text: '@agents:', continue: true })
    const actions = await source.candidates(session, { ...request('agents:'), drilled: true })
    expect(actions.map(row => row.name)).toEqual(['agent.confirmImport', 'agent.back'])
    expect(imported).not.toHaveBeenCalled()
    const outcome = source.onPick(pick(actions[0]!))
    expect(outcome).toBe('handled')
    await vi.waitFor(() => expect(imported).toHaveBeenCalledWith(session.sessionId, agentRow().id))
  })

  it.each([
    [false, false, []],
    [true, false, ['agent.confirmImport', 'agent.back']],
    [false, true, ['agent.confirmSummary', 'agent.back']],
    [true, true, ['agent.import', 'agent.resume', 'agent.back']],
  ] as const)('exposes only enabled actions (import=%s, summary=%s)', async (showImport, showSummary, names) => {
    const imported = vi.fn(async () => undefined)
    const resumed = vi.fn(async () => undefined)
    const source = createLocalAgentSource(async () => [agentRow()], undefined, options({ limit: 1 }), imported, resumed,
      { showImport, showSummary, skipConfirmation: false })
    const candidate = (await source.candidates(session, request()))[0]!
    expect(Boolean(candidate.drill)).toBe(names.length > 0)
    expect(candidate.hint).toBe(showImport && showSummary ? 'agent.actions' : showImport ? 'agent.importHint' : showSummary ? 'settings.agentSummary' : undefined)
    expect(source.onPick(pick(candidate))).toHaveProperty('insert')
    const drilled = source.onPick({ ...pick(candidate), action: 'drill' })
    if (names.length === 0) expect(drilled).toBeUndefined()
    else {
      const rows = await source.candidates(session, { ...request('agents:'), drilled: true })
      expect(rows.map(row => row.name)).toEqual(names)
    }
    expect(imported).not.toHaveBeenCalled()
    expect(resumed).not.toHaveBeenCalled()
  })

  it.each([true, false])('executes the sole action directly when confirmation is disabled (import=%s)', async showImport => {
    const imported = vi.fn(async () => undefined)
    const resumed = vi.fn(async () => undefined)
    const source = createLocalAgentSource(async () => [agentRow()], undefined, options(), imported, resumed,
      { showImport, showSummary: !showImport, skipConfirmation: true })
    const candidate = (await source.candidates(session, request()))[0]!
    const input = { ...pick(candidate), action: 'drill' as const }
    expect(source.onPick(input)).toBe('handled')
    source.onPick(input)
    await vi.waitFor(() => expect(showImport ? imported : resumed).toHaveBeenCalledTimes(1))
    if (!showImport) expect(resumed).toHaveBeenCalledWith(session.sessionId, agentRow().id, input.span)
  })

  it.each([false, true])('honors import confirmation from the two-action menu (skip=%s)', async skipConfirmation => {
    const imported = vi.fn(async () => undefined)
    const updateMenu = vi.fn(() => true)
    const source = createLocalAgentSource(async () => [agentRow()], undefined, options({ updateMenu }), imported, vi.fn(),
      { showImport: true, showSummary: true, skipConfirmation })
    const candidate = (await source.candidates(session, request()))[0]!
    source.onPick({ ...pick(candidate), action: 'drill' })
    const menu = await source.candidates(session, { ...request('agents:'), drilled: true })
    source.onPick(pick(menu[0]!))
    if (!skipConfirmation) {
      await Promise.resolve()
      expect(imported).not.toHaveBeenCalled()
      expect(updateMenu).toHaveBeenCalled()
      const confirmation = await source.candidates(session, { ...request('agents:'), drilled: true })
      expect(confirmation.map(row => row.name)).toEqual(['agent.confirmImport', 'agent.back'])
      source.onPick(pick(menu[0]!))
      await Promise.resolve()
      expect(imported).not.toHaveBeenCalled()
      source.onPick(pick(confirmation[0]!))
    }
    await vi.waitFor(() => expect(imported).toHaveBeenCalledTimes(1))
  })

  it('hides Tab for unsupported formats when only summary is enabled', async () => {
    const source = createLocalAgentSource(async () => [agentRow({ id: localLocatorId({source:'cursor',path:'C:/history/test.jsonl',sessionId:'test'}), kind: 'cursor' })], undefined, options(),
      vi.fn(), vi.fn(), { showImport: false, showSummary: true, skipConfirmation: false })
    const candidate = (await source.candidates(session, request()))[0]!
    expect(candidate.drill).toBeUndefined()
    expect(source.onPick(pick(candidate))).toHaveProperty('insert')
  })

  it('opens import confirmation instead of inserting a reference for import-only sources', async () => {
    const imported = vi.fn(async () => undefined)
    const source = createLocalAgentSource(async () => [agentRow({ id: 'scan:opaque', kind: 'trae', importOnly: true, importStatus: 'not-imported' })], undefined, options(), imported)
    const row = (await source.candidates(session, request()))[0]!
    expect(row.description).toContain('agent.importOnly')
    expect(row.description).toContain('agent.status.not-imported')
    expect(source.onPick(pick(row))).toEqual({ text: '@agents:', continue: true })
    expect(imported).not.toHaveBeenCalled()
    const confirmation = await source.candidates(session, { ...request('agents:'), drilled: true })
    source.onPick(pick(confirmation[0]!))
    await vi.waitFor(() => expect(imported).toHaveBeenCalledWith(session.sessionId, 'scan:opaque'))
  })

  it('keeps scan warnings visible without making them insertable', async () => {
    const source = createLocalAgentSource(async () => [agentRow({ id: 'warning:0', kind: 'scan-warning', warning: 'Permission denied' }), agentRow()], undefined, options({ limit: 1 }))
    const rows = await source.candidates(session, request())
    expect(rows).toHaveLength(2)
    expect(rows[0]?.name).toBe('agent.scanWarning')
    expect(source.onPick(pick(rows[0]!))).toBe('handled')
    expect(source.onPick(pick(rows[1]!))).toHaveProperty('insert')
  })

  it('escapes a title that would otherwise break out of the mention it is written into', async () => {
    const row = agentRow({ label: 'why does ](evil) fail', provider: '' })
    const source = createLocalAgentSource(async () => [row], undefined, options({ order: 25 }))
    const candidate = (await source.candidates(session, request()))[0]!
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    await expect(source.codec?.serialize(outcome.insert.ref, new AbortController().signal))
      .resolves.toBe(`@[why does (evil) fail](${agentReferenceUri(row.id)})`)
  })

  it('stays out of a query scoped to another group and out of an open quoted file token', async () => {
    const source = createLocalAgentSource(async () => [agentRow()], undefined, options({ order: 25 }))
    await expect(source.candidates(session, request('command:index'))).resolves.toEqual([])
    await expect(source.candidates(session, request('path with', true))).resolves.toEqual([])
  })
})

describe('cloud drive files', () => {
  const driveRow = (over: Partial<DriveCandidate> = {}): DriveCandidate => ({
    id: 'openlist:eyJ2IjoxLCJwYXRoIjoiL25vdGVzL3F1YXJ0ZXJseS1ub3Rlcy5tZCJ9', label: 'quarterly-notes.md',
    provider: 'OpenList', origin: '/notes', ...over,
  })

  it('uses the canonical opaque dsh-ref URI, so the host dispatches to the cloud-drive source', () => {
    const uri = driveReferenceUri('openlist:eyJ2IjoxLCJwYXRoIjoiL25vdGVzL3F1YXJ0ZXJseS1ub3Rlcy5tZCJ9')
    expect(uri).toMatch(/^dsh-ref:[A-Za-z0-9_-]+$/)
    expect(decodeReferenceUri(uri)).toEqual({ source: 'cloud-drive', id: 'openlist:eyJ2IjoxLCJwYXRoIjoiL25vdGVzL3F1YXJ0ZXJseS1ub3Rlcy5tZCJ9' })
  })

  it('answers only to the drive shortcut', () => {
    for (const prefix of ['drive']) {
      expect(scopedQuery(`${prefix}:notes`, 'drives')).toBe('notes')
      expect(scopedQuery(`${prefix}:notes`, 'files')).toBeUndefined()
    }
    expect(scopedQuery('drives:notes', 'drives')).toBe('drives:notes')
    expect(scopedQuery('网盘', 'drives')).toBe('网盘')
  })

  it('routes a configured shortcut to its source', () => {
    expect(scopedQuery('f:notes', 'files', 'f')).toBe('notes')
    expect(scopedQuery('f:notes', 'drives', undefined, { f: 'files' })).toBeUndefined()
    expect(scopedQuery('f:notes', 'files', undefined, { f: 'files' })).toBe('notes')
    expect(scopedQuery('shared:notes', 'files', undefined, { shared: ['files', 'drives'] })).toBe('notes')
    expect(scopedQuery('shared:notes', 'drives', undefined, { shared: ['files', 'drives'] })).toBe('notes')
    expect(scopedQuery('shared:notes', 'agents', undefined, { shared: ['files', 'drives'] })).toBeUndefined()
    expect(scopedQuery('shared:notes', 'files', 'shared', { shared: ['files', 'drives'] })).toBe('notes')
    expect(scopedQuery('shared:notes', 'drives', 'shared', { shared: ['files', 'drives'] })).toBe('notes')
  })

  it('names the holding drive and its path, and numbers files that share a name', async () => {
    const source = createCloudDriveSource(async () => [
      driveRow(),
      driveRow({ id: 'openlist:eyJ2IjoxLCJwYXRoIjoiL2FyY2hpdmUvcXVhcnRlcmx5LW5vdGVzLm1kIn0', origin: '/archive' }),
      driveRow({ id: 'openlist:eyJ2IjoxLCJwYXRoIjoiL3VudGl0bGVkIn0', label: '', provider: '', origin: undefined }),
    ], undefined, options({ order: 35 }))
    const candidates = await source.candidates(session, request('drives'))
    expect(source.name).toBe(DRIVE_SOURCE)
    expect(candidates.map(row => row.name)).toEqual(['quarterly-notes.md', 'quarterly-notes.md (2)', 'Untitled'])
    expect(candidates[0]?.icon).toBe(`${DRIVE_ICON_MARKER}${PICKER_ICON_MARKER.text}`)
    expect(candidates[0]?.description).toBe('OpenList · /notes')
    expect(driveMenuIconKind(candidates[0]?.description ?? '')).toBe('text')
    // Neither the drive nor the folder is known for this one; the group's own
    // name is the honest fallback.
    expect(candidates[2]?.description).toBe('Cloud drive files')
  })

  it('retains exact cloud folder types for the alpha menu projection', async () => {
    const source = createCloudDriveSource(async () => [driveRow({ label: 'docs', origin: '/docs', isDirectory: true })], undefined, options({ order: 35 }))
    const candidate = (await source.candidates(session, request('drives')))[0]!
    expect(driveMenuIconKind(candidate.description ?? '')).toBe('folder')
  })

  it('warns that fallback results may be incomplete without changing the reference id', async () => {
    const row = driveRow({ searchIncomplete: true })
    const source = createCloudDriveSource(async () => [row], undefined, options({ order: 35 }))
    const candidate = (await source.candidates(session, request('drives')))[0]!
    expect(candidate.description).toContain('Results may be incomplete')
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    expect(JSON.parse(outcome.insert.ref)).toMatchObject({ id: row.id })
  })

  it('returns the previous drive list immediately and refreshes it in place', async () => {
    let resolveRefresh!: (rows: readonly DriveCandidate[]) => void
    let calls = 0
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const source = createCloudDriveSource(async () => {
      if (++calls === 1) return [driveRow({ label: 'Old.md' })]
      return await new Promise(resolve => { resolveRefresh = resolve })
    }, undefined, options({ order: 35, updateMenu }))

    expect((await source.candidates(session, request('drives')))[0]?.name).toBe('Old.md')
    expect((await source.candidates(session, request('drives')))[0]?.name).toBe('Old.md')
    expect(calls).toBe(2)

    resolveRefresh([driveRow({ label: 'Fresh.md' })])
    await vi.waitFor(() => expect(updateMenu.mock.calls.at(-1)?.[0].candidates[0]?.name).toBe('Fresh.md'))
  })

  it('uses the mounted Baidu source logo', async () => {
    const source = createCloudDriveSource(async () => [driveRow({ origin: '/baidunetdisk/docs' })], undefined, options({ order: 35 }))
    const candidate = (await source.candidates(session, request('drives')))[0]!
    expect(candidate.icon).toBe(`${DRIVE_ICON_MARKER}${PICKER_ICON_MARKER.text}`)
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    expect(outcome.insert.label).toBe('BaiduNetdisk·quarterly-notes.md')
  })

  it('inserts a file chip while serializing the canonical mention on send', async () => {
    const row = driveRow()
    const source = createCloudDriveSource(async () => [row], undefined, options({ order: 35 }))
    const candidate = (await source.candidates(session, request()))[0]!
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    expect(outcome.insert).toMatchObject({
      source: DRIVE_SOURCE, label: 'OpenList·quarterly-notes.md', appearance: 'file',
    })
    expect(outcome.insert.label).not.toContain(DRIVE_ICON_MARKER)
    const mention = `@[OpenList·quarterly-notes.md](${driveReferenceUri(row.id)})`
    await expect(source.codec?.serialize(outcome.insert.ref, new AbortController().signal)).resolves.toBe(mention)
    expect(source.codec?.clipboardText(outcome.insert.ref)).toBe(mention)
    // The ref the chip carries is the plugin's own, never the drive's path —
    // and never anything the account signed.
    expect(outcome.insert.ref).not.toContain('/notes')
  })

  it('navigates folders without inserting a folder reference', async () => {
    const source = createCloudDriveSource(async query => query === '/notes/'
      ? [driveRow({ label: 'archive', origin: '/notes/archive', isDirectory: true })]
      : [], undefined, options({ order: 35 }))
    const candidate = (await source.candidates(session, request('drive:/notes/'))).find(row => row.name.includes('archive'))!
    expect(source.onPick(pick(candidate))).toEqual({ text: '@"drive:/notes/archive/', continue: true })
  })

  it('keeps navigating a quoted drive path containing spaces', async () => {
    const path = '/baidunetdisk/03、（13课）Matlab与机器学习的入门 进阶与提高/'
    const search = vi.fn(async () => [driveRow({ label: '01 MATLAB入门基础', origin: `${path}01 MATLAB入门基础`, isDirectory: true })])
    const source = createCloudDriveSource(search, undefined, options({ order: 35 }))
    const candidates = await source.candidates(session, request(`drive:${path}`, true))
    expect(search).toHaveBeenCalledWith(path, expect.any(AbortSignal), 50)
    expect(candidates.some(row => row.name.includes('01 MATLAB入门基础'))).toBe(true)
  })

  it('closes a quoted folder-navigation token on space', () => {
    const source = createCloudDriveSource(async () => [], undefined, options({ order: 35 }))
    expect(source.matchSpace?.(session, '@drive:/baidunetdisk/path with spaces/'))
      .toEqual({ text: '@"drive:/baidunetdisk/path with spaces/" ' })
  })

  it('escapes a filename that would otherwise break out of the mention it is written into', async () => {
    const row = driveRow({ label: 'why ](evil).md', provider: '' })
    const source = createCloudDriveSource(async () => [row], undefined, options({ order: 35 }))
    const candidate = (await source.candidates(session, request()))[0]!
    const outcome = source.onPick(pick(candidate))
    if (outcome === undefined || outcome === 'handled' || !('insert' in outcome)) throw new Error('expected insert')
    await expect(source.codec?.serialize(outcome.insert.ref, new AbortController().signal))
      .resolves.toBe(`@[why (evil).md](${driveReferenceUri(row.id)})`)
  })

  it('stays out of a query scoped to another group and out of an open quoted file token', async () => {
    const search = vi.fn(async () => [driveRow()])
    const source = createCloudDriveSource(search, undefined, options({ order: 35 }))
    await expect(source.candidates(session, request('agent:probe'))).resolves.toEqual([])
    // A quoted token is a workspace path completion, and a remote file is not
    // on this filesystem — so this group asks the host nothing at all.
    await expect(source.candidates(session, request('path with', true))).resolves.toEqual([])
    expect(search).not.toHaveBeenCalled()
  })

  it('formats local plugin candidates and inserts @mention on pick', async () => {
    const plugins = [
      { id: 'cost-meter', name: 'dsh-cost-meter', label: 'dsh-cost-meter', version: '^1.8.15', status: 'live' as const, type: 'community', directory: 'C:\\dsh-ecosystem\\external-repos\\dsh-cost-meter' },
      { id: 'automation', name: '@dsh-external/dsh-automation', label: '@dsh-external/dsh-automation', version: 'github:titanwings/dsh-automation', status: 'disabled' as const, type: 'git' },
    ]
    const source = createPluginSource(async () => plugins, undefined, options())
    const candidates = await source.candidates(session, request())
    expect(candidates).toHaveLength(2)
    expect(candidates[0]).toMatchObject({
      name: 'dsh-cost-meter',
      description: '^1.8.15 · Running',
    })
    expect(candidates[1]).toMatchObject({
      name: '@dsh-external/dsh-automation',
      description: 'github:titanwings/dsh-automation · Disabled',
    })
    for (const candidate of candidates) {
      const result = source.onPick(pick(candidate!))
      expect(result).toMatchObject({ insert: { source: PLUGIN_SOURCE, label: candidate.name, appearance: 'session' } })
      if (typeof result === 'object' && result && 'insert' in result) {
        expect(result.insert.ref).toContain('dsh-ref:')
        expect(result.insert.ref).not.toContain('C:/')
        expect(await source.codec!.serialize(result.insert.ref, new AbortController().signal)).toBe(result.insert.ref)
      }
    }
    const filtered = await source.candidates(session, request('cost'))
    expect(filtered).toHaveLength(1)
    expect(filtered[0]?.name).toBe('dsh-cost-meter')
  })

  it.each(['/home/user/my plugin', 'C:\\Users\\my plugin\\', '/'])('inserts a native chip for %s', async directory => {
    const source = createPluginSource(async () => [{ id: 'local', name: 'local', label: 'local', status: 'inert', directory }], undefined, options())
    const [candidate] = await source.candidates(session, request())
    expect(source.onPick(pick(candidate!))).toMatchObject({ insert: { source: 'All local plugins', label: 'local', appearance: 'session' } })
  })

  it('does not search plugins during quoted file completion or insert unrepresentable paths', async () => {
    const load = vi.fn(async () => [{ id: 'local', name: 'local', label: 'local', status: 'inert' as const, directory: '/path/with"quote' }])
    const source = createPluginSource(load, undefined, options())
    expect(await source.candidates(session, request('path with', true))).toEqual([])
    expect(load).not.toHaveBeenCalled()
    const [candidate] = await source.candidates(session, request('plugin:local'))
    expect(source.onPick(pick(candidate!))).toMatchObject({ insert: { source: PLUGIN_SOURCE, label: 'local', appearance: 'session' } })
  })
})

describe('search debounce', () => {
  it('answers an empty query immediately', async () => {
    const debounce = createSearchDebounce<string>()
    await expect(debounce.run('', new AbortController().signal, async () => ['row'])).resolves.toEqual(['row'])
  })

  it('drops a superseded query and always refetches repeated queries', async () => {
    const debounce = createSearchDebounce<string>()
    const controller = new AbortController()
    const pending = debounce.run('cache', controller.signal, async () => ['stale'])
    controller.abort()
    await expect(pending).resolves.toEqual([])
    let fetches = 0
    const run = () => debounce.run('', new AbortController().signal, async () => { fetches++; return ['row'] })
    await run(); await run()
    expect(fetches).toBe(2)
  })
})

function searchRow(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    uriId: 'id', provider: 'chatgpt', title: 'Cache design notes', url: 'https://example.test/c/1',
    updatedAt: '2026-08-17T00:00:00.000Z', turnCount: 24, partial: false,
    syncedAt: '2026-08-17T00:00:00.000Z', matchedVia: 'title', ...overrides,
  }
}

describe('Chat Import installation', () => {
  type Status = { state: 'ready' | 'incompatible' | 'unavailable' | 'disabled' | 'installing' | 'restart-required'; version: string; missing: string[]; canUpgrade: boolean; error?: string }
  const absent: Status = { state: 'unavailable', version: '', missing: ['importPath'], canUpgrade: true }
  const ready: Status = { state: 'ready', version: '0.26.6', missing: [], canUpgrade: false }
  const agent: AgentCandidate = { id: localLocatorId({ source: 'codex', path: 'C:/history/one.jsonl', sessionId: 'one' }), kind: 'codex', label: 'Fix login', provider: 'Codex' }
  const setup = (status: () => Promise<Status>, upgrade = vi.fn(async () => undefined), actions?: { showImport: boolean; showSummary: boolean; skipConfirmation: boolean }) => {
    const updateMenu = vi.fn((_update: PickerMenuUpdate) => true)
    const importAndOpen = vi.fn(async () => undefined)
    const source = createLocalAgentSource(async () => [agent], undefined, options({ updateMenu }), importAndOpen, undefined, actions, { status, upgrade })
    const shown = () => updateMenu.mock.calls.at(-1)![0]
    const rowNamed = (name: string) => shown().candidates.find(row => row.name === name)!
    /** Drill into the conversation and choose to import it. */
    const chooseImport = async () => {
      const [row] = await source.candidates(session, request())
      const drilled = source.onPick({ ...pick(row!), action: 'drill' })
      expect(drilled).toEqual({ text: '@agents:', continue: true })
      const [first] = await source.candidates(session, { ...request('agents:'), drilled: true })
      expect(source.onPick(pick(first!))).toBe('handled')
    }
    return { source, updateMenu, importAndOpen, upgrade, shown, rowNamed, chooseImport }
  }

  it.each(['', 'agent:', 'codex:login', 'nothing like it'])('never offers an installation among the results of %j', async query => {
    const status = vi.fn(async () => absent)
    const { source, upgrade } = setup(status)
    const rows = await source.candidates(session, request(query))
    expect(rows.map(row => row.name).filter(name => name.startsWith('chatImport.'))).toEqual([])
    for (const row of rows) source.onPick(pick(row))
    expect(upgrade).not.toHaveBeenCalled()
    expect(status).not.toHaveBeenCalled()
  })

  it('asks to install only after the user chose to import, with going back selected', async () => {
    const { source, upgrade, importAndOpen, shown, rowNamed, chooseImport } = setup(async () => absent)
    await chooseImport()
    await vi.waitFor(() => expect(shown().candidates.map(row => row.name)).toEqual(['agent.back', 'chatImport.confirmInstall']))
    expect(shown().highlight).toBe(0)
    expect(upgrade).not.toHaveBeenCalled()
    expect(importAndOpen).not.toHaveBeenCalled()
    expect(source.onPick(pick(rowNamed('agent.back')))).toEqual({ text: '@', continue: true })
    expect(upgrade).not.toHaveBeenCalled()
  })

  it('installs once after the confirmation, then waits for the import to be picked', async () => {
    let status = absent
    let done!: () => void
    const upgrade = vi.fn(() => new Promise<undefined>(resolve => { done = () => { status = ready; resolve(undefined) } }))
    const { source, importAndOpen, rowNamed, shown, chooseImport } = setup(async () => status, upgrade)
    await chooseImport()
    await vi.waitFor(() => expect(rowNamed('chatImport.confirmInstall')).toBeDefined())
    const confirm = rowNamed('chatImport.confirmInstall')
    expect(source.onPick(pick(confirm))).toBe('handled')
    expect(source.onPick(pick(confirm))).toBe('handled')
    expect(upgrade).toHaveBeenCalledOnce()
    done()
    await vi.waitFor(() => expect(shown().candidates.map(row => row.name)).toEqual(['agent.confirmImport', 'agent.back']))
    expect(importAndOpen).not.toHaveBeenCalled()
    source.onPick(pick(rowNamed('agent.confirmImport')))
    await vi.waitFor(() => expect(importAndOpen).toHaveBeenCalledOnce())
  })

  it('still confirms the installation when import confirmation is switched off', async () => {
    const { source, upgrade, rowNamed } = setup(async () => absent, undefined, { showImport: true, showSummary: false, skipConfirmation: true })
    const [row] = await source.candidates(session, request())
    expect(source.onPick({ ...pick(row!), action: 'drill' })).toBe('handled')
    await vi.waitFor(() => expect(rowNamed('chatImport.confirmInstall')).toBeDefined())
    expect(upgrade).not.toHaveBeenCalled()
  })

  it('keeps a failed installation retryable with the error on the row', async () => {
    const upgrade = vi.fn<() => Promise<undefined>>().mockRejectedValueOnce(new Error('network failed')).mockResolvedValue(undefined)
    const { source, rowNamed, chooseImport } = setup(async () => ({ ...absent, version: '0.25.2' }), upgrade)
    await chooseImport()
    await vi.waitFor(() => expect(rowNamed('chatImport.confirmUpgrade')).toBeDefined())
    source.onPick(pick(rowNamed('chatImport.confirmUpgrade')))
    await vi.waitFor(() => expect(rowNamed('chatImport.confirmUpgrade').description).toBe('network failed'))
    source.onPick(pick(rowNamed('chatImport.confirmUpgrade')))
    await vi.waitFor(() => expect(upgrade).toHaveBeenCalledTimes(2))
  })

  it.each(['disabled', 'installing', 'restart-required'] as const)('explains %s on the import row instead of importing', async state => {
    const { importAndOpen, upgrade, shown, chooseImport } = setup(async () => ({ ...absent, state, canUpgrade: false, error: 'details' }))
    await chooseImport()
    await vi.waitFor(() => expect(shown().candidates[0]?.description).toBe(`chatImport.${state} · details`))
    expect(importAndOpen).not.toHaveBeenCalled()
    expect(upgrade).not.toHaveBeenCalled()
  })
})
