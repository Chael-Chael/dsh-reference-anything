import { agentCatalogKey } from '../src/client/catalog.ts'
import { createMenuQuery } from '../src/client/menu-query.ts'
import { filterMenuCatalog } from '../src/client/reference-group.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCatalogCache, filterAgentCatalog } from '../src/client/catalog.ts'
import { AgentScanCache } from '../src/agent-scan-cache.ts'
import { setQueryTimingSink, type QueryTiming } from '../src/client/query-timing.ts'
import { createSearchDebounce } from '../src/client/source.ts'
import { createTtlLoader } from '../src/client/ttl-loader.ts'
import { timeHostQuery } from '../src/query-timing.ts'

afterEach(() => { setQueryTimingSink(undefined); vi.useRealTimers(); vi.unstubAllEnvs() })

it('shares one load within the TTL, retries a failure and accepts a known value', async () => {
  let clock = 0
  const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('ready')
  const loader = createTtlLoader<string>(load, 1_000, () => clock)
  await expect(loader.get()).rejects.toThrow('offline')
  expect(await Promise.all([loader.get(), loader.get()])).toEqual(['ready', 'ready'])
  expect(load).toHaveBeenCalledTimes(2)
  clock = 999
  await loader.get()
  expect(load).toHaveBeenCalledTimes(2)
  clock = 1_000
  await loader.get()
  expect(load).toHaveBeenCalledTimes(3)
  loader.set('upgraded')
  expect(await loader.get()).toBe('upgraded')
  loader.clear()
  await loader.get()
  expect(load).toHaveBeenCalledTimes(4)
})

it('answers an expired scan from the stale snapshot and refreshes in the background', async () => {
  vi.useFakeTimers()
  const cache = new AgentScanCache(1_000, true), owner = {}, signal = new AbortController().signal
  const first = { sessions: [], warnings: [] }
  const second = { sessions: [], warnings: [{ format: 'codex', target: 'x', error: 'changed' }] }
  let finish!: (value: typeof second) => void
  const scan = vi.fn().mockResolvedValueOnce(first).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual(first)
  vi.advanceTimersByTime(1_001)
  expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual(first)
  expect(scan).toHaveBeenCalledTimes(2)
  finish(second)
  await vi.waitFor(async () => expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual(second))
  expect(scan).toHaveBeenCalledTimes(2)
})

it('keeps the stale snapshot when the background refresh fails', async () => {
  vi.useFakeTimers()
  const cache = new AgentScanCache(1_000, true), owner = {}, signal = new AbortController().signal
  const first = { sessions: [], warnings: [] }
  const scan = vi.fn().mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(first)
  await cache.read(owner, '', 'codex', scan, signal)
  vi.advanceTimersByTime(1_001)
  expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual(first)
  await Promise.resolve(); await Promise.resolve()
  expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual(first)
})

it('reports debounce and fetch time only when timing is enabled', async () => {
  const timings: QueryTiming[] = []
  const debounce = createSearchDebounce<number>('agents')
  await debounce.run('', new AbortController().signal, async () => [1])
  expect(timings).toEqual([])
  setQueryTimingSink(timing => timings.push(timing))
  await debounce.run('ab', new AbortController().signal, async () => [1, 2])
  expect(timings).toHaveLength(1)
  expect(timings[0]).toMatchObject({ source: 'agents', query: 'ab', rows: 2, aborted: false })
  expect(timings[0]!.debounceMs).toBeGreaterThanOrEqual(90)
  expect(timings[0]!.fetchMs).toBeGreaterThanOrEqual(0)
})

it('logs Host compute only with REFERENCE_ANYTHING_PERF=1', async () => {
  const sink = vi.fn()
  expect(await timeHostQuery('agents', 'x', async () => [1], sink)).toEqual([1])
  expect(sink).not.toHaveBeenCalled()
  vi.stubEnv('REFERENCE_ANYTHING_PERF', '1')
  await timeHostQuery('agents', 'x', async () => [1, 2], sink)
  expect(sink).toHaveBeenCalledWith(expect.stringMatching(/host agents query="x" computeMs=\d+\.\d rows=2/u))
})

describe('catalog cache', () => {
  const catalog = (items: string[]) => ({ items, complete: true })
  it('loads once, serves fresh, returns stale at once while refreshing, and drops failures', async () => {
    let clock = 0
    const cache = createCatalogCache<string>(100, () => clock)
    const signal = new AbortController().signal
    let finish!: (value: { items: string[]; complete: boolean }) => void
    const load = vi.fn().mockResolvedValueOnce(catalog(['a'])).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    expect((await Promise.all([cache.get('k', signal, load), cache.get('k', signal, load)])).map(value => value.items)).toEqual([['a'], ['a']])
    expect(load).toHaveBeenCalledTimes(1)
    clock = 100
    expect((await cache.get('k', signal, load)).items).toEqual(['a'])
    expect((await cache.get('k', signal, load)).items).toEqual(['a'])
    expect(load).toHaveBeenCalledTimes(2)
    finish(catalog(['b']))
    await vi.waitFor(async () => expect((await cache.get('k', signal, load)).items).toEqual(['b']))
    const failing = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(catalog(['c']))
    await expect(cache.get('other', signal, failing)).rejects.toThrow('offline')
    expect((await cache.get('other', signal, failing)).items).toEqual(['c'])
  })

  it('lets one waiter cancel without cancelling the shared load, and clear discards an in-flight load', async () => {
    const cache = createCatalogCache<string>(100)
    let finish!: (value: { items: string[]; complete: boolean }) => void
    let loadSignal!: AbortSignal
    const load = vi.fn((signal: AbortSignal) => { loadSignal = signal; return new Promise<{ items: string[]; complete: boolean }>(resolve => { finish = resolve }) })
    const controller = new AbortController()
    const first = cache.get('k', controller.signal, load)
    const second = cache.get('k', new AbortController().signal, load)
    controller.abort(new Error('typed on'))
    await expect(first).rejects.toThrow('typed on')
    finish(catalog(['a']))
    expect((await second).items).toEqual(['a'])
    const third = cache.get('j', new AbortController().signal, load)
    cache.clear()
    expect(loadSignal.aborted).toBe(true)
    finish(catalog(['late']))
    await third
    const fresh = vi.fn().mockResolvedValue(catalog(['new']))
    expect((await cache.get('j', new AbortController().signal, fresh)).items).toEqual(['new'])
  })

  it('filters a catalog like the Host: substring on match text, kind, warnings kept', () => {
    const rows = [
      { kind: 'codex', label: 'Fix login', match: 'fix login\n/x/.codex/a.jsonl' },
      { kind: 'claude-code', label: 'Login page', match: 'login page\n/x/.claude/b.jsonl' },
      { kind: 'scan-warning', label: 'codex', warning: 'denied' },
      { kind: 'codex', label: 'No Match Text' },
    ]
    expect(filterAgentCatalog(rows, 'LOGIN').map(row => row.label)).toEqual(['Fix login', 'Login page', 'codex'])
    expect(filterAgentCatalog(rows, '.codex', 'codex').map(row => row.label)).toEqual(['Fix login', 'codex'])
    expect(filterAgentCatalog(rows, 'match text').map(row => row.label)).toEqual(['codex', 'No Match Text'])
  })
})

it('answers a seeded snapshot at once and rescans behind it', async () => {
  const cache = new AgentScanCache(30_000, true), owner = {}, signal = new AbortController().signal
  const saved = { sessions: [{ format: 'codex', sessionId: 's', sourcePath: '/s.jsonl' }], warnings: [] }
  let finish!: (value: unknown) => void
  const scan = vi.fn(() => new Promise(resolve => { finish = resolve }))
  cache.seed(owner, '', 'codex', saved)
  expect(cache.has(owner, '', 'codex')).toBe(true)
  expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual(saved)
  expect(scan).toHaveBeenCalledOnce()
  finish({ sessions: [], warnings: [] })
  await vi.waitFor(async () => expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual({ sessions: [], warnings: [] }))
  cache.seed(owner, '', 'codex', saved)
  expect(await cache.read(owner, '', 'codex', scan, signal)).toEqual({ sessions: [], warnings: [] })
  cache.seed(owner, '', 'broken', { sessions: 'nope' })
  expect(cache.has(owner, '', 'broken')).toBe(false)
})

describe('core @ menu engine for defineReferenceGroup', () => {
  const signal = () => new AbortController().signal
  it('merges a partial catalog with a debounced Host search, local hits first and deduplicated', async () => {
    const catalog = vi.fn(async () => ({ items: [{ id: 'a', title: 'alpha' }], complete: false }))
    const search = vi.fn(async () => [{ id: 'a', title: 'alpha' }, { id: 'b', title: 'alpine' }])
    const engine = createMenuQuery(() => ({ catalog, search }), 15_000)
    expect((await engine.find('src', 'al', 10, signal())).map(item => item.id)).toEqual(['a', 'b'])
    expect(search).toHaveBeenCalledWith('src', 'al', 10, expect.any(AbortSignal))
  })

  it('falls back to search when the catalog fails, and reloads after clear', async () => {
    let fail = true
    const catalog = vi.fn(async () => { if (fail) throw new Error('old host'); return { items: [{ id: 'x', title: 'xray' }], complete: true } })
    const search = vi.fn(async () => [{ id: 's', title: 'served' }])
    const engine = createMenuQuery(() => ({ catalog, search }), 15_000)
    expect((await engine.find('src', '', 10, signal())).map(item => item.id)).toEqual(['s'])
    fail = false
    engine.clear()
    expect((await engine.find('src', 'xr', 10, signal())).map(item => item.id)).toEqual(['x'])
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('ranks catalog rows like the Host title search and matches the extra match text', () => {
    const items = [{ id: '1', title: 'Weekly plan' }, { id: '2', title: 'plan' }, { id: '3', title: 'notes', match: 'notes projects/planner' }]
    expect(filterMenuCatalog(items, 'plan', 10).map(item => item.id)).toEqual(['2', '1', '3'])
    expect(filterMenuCatalog(items, '', 2).map(item => item.id)).toEqual(['1', '2'])
  })
})

describe('local-agent catalog key', () => {
  const sessions = (byId: Record<string, { cwd?: string }>) => ({ list: { getSnapshot: () => ({ byId }) } })
  it('shares one catalog across sessions of the same working directory', () => {
    const list = sessions({ a: { cwd: 'D:\\work\\proj\\' }, b: { cwd: 'D:/work/proj' }, c: { cwd: '/other' }, d: {} })
    expect(agentCatalogKey(list, 'a')).toBe(agentCatalogKey(list, 'b'))
    expect(agentCatalogKey(list, 'c')).not.toBe(agentCatalogKey(list, 'a'))
    // Unknown to the session list yet: its own entry, never another workspace's.
    expect(agentCatalogKey(list, 'd')).toBe('session:d')
    expect(agentCatalogKey(undefined, 'e')).toBe('session:e')
  })
})
