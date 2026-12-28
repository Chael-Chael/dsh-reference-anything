import { afterAll, afterEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { LocalConversationScanner } from '../src/local-conversation-scanner.ts'
import { ALL_LOCAL_AGENTS } from '../src/wire.ts'
import { scanFormat } from '../src/chat-import-discovery.ts'
// @ts-expect-error generated JavaScript bundle
import { FORMATS } from '../vendor/chat-import-reader/scanners.mjs'
import { removeTemp } from './helpers/temp.ts'

// Scans of different paths share one worker process, as they do in the plugin.
const shared = new LocalConversationScanner()
afterAll(() => { shared.dispose() })
// For tests that restart the worker themselves.
let scanner = new LocalConversationScanner()
afterEach(() => { scanner.dispose(); scanner = new LocalConversationScanner() })

it('bundles all sources without plugin lifecycle or mutation code', async () => {
  expect([...FORMATS].sort()).toEqual(ALL_LOCAL_AGENTS.map(scanFormat).sort())
  const bundle = await readFile(resolve('vendor/chat-import-reader/scanners.mjs'), 'utf8')
  expect(bundle).not.toMatch(/\b(?:writeFile|writeFileSync|mkdir|unlink|rename|createSession|rememberImport)\b/)
})

it.each([
  ['claude', 'sess-simple-001.jsonl'], ['codex', 'codex-simple.jsonl'], ['cursor', 'cursor-simple.jsonl'],
  ['gemini', 'gemini-simple.json'], ['reasonix', 'reasonix-v1.jsonl'], ['qoder', 'qoder-simple.jsonl'],
  ['pi', 'pi-simple.jsonl'], ['chatgpt', 'chatgpt-export.json'],
  ['copilot-cli', 'copilot-cli.jsonl'], ['copilot-vscode', 'copilot-vscode.json'],
])('scans a real upstream %s fixture without Chat Import', async (format, fixture) => {
  const before = await readFile(resolve('tests/fixtures/chat-import-reader', fixture))
  const dir = await mkdtemp(join(tmpdir(), 'scan-layout-'))
  const layout: Record<string, string> = { 'copilot-vscode': 'workspaceStorage/example/chatSessions/sample.json', 'copilot-cli': 'session-state/11111111-2222-3333-4444-555555555555/events.jsonl', cursor: 'agent-transcripts/sample/sample.jsonl', gemini: 'session-sample.json', reasonix: 'desktop-sample.jsonl', qoder: '.qoder/projects/sample/qoder-simple.jsonl' }
  const path = join(dir, layout[format] ?? fixture)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, before)
    const result = await shared.scanDiscover({ format, path })
    expect(result.warnings).toEqual([])
    expect(result.sessions.length).toBeGreaterThan(0)
    expect(result.sessions.every(row => row.format === format && row.sessionId && row.sourcePath === path && row.importStatus === undefined)).toBe(true)
    expect(await readFile(path)).toEqual(before)
    if (format.startsWith('copilot-')) expect((await shared.scanDiscover({ format, path: dir })).sessions.length).toBeGreaterThan(0)
  } finally { await removeTemp(dir) }

})

it('reports database corruption and treats missing roots as empty', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reference-scan-'))
  try {
    const path = join(dir, 'opencode.db')
    await writeFile(path, 'broken database')
    expect((await shared.scanDiscover({ format: 'opencode', path })).warnings).not.toEqual([])
    expect(await shared.scanDiscover({ format: 'codex', path: join(dir, 'missing') })).toEqual({ sessions: [], warnings: [] })
  } finally { await removeTemp(dir) }
})

it('scans cached Doubao sessions from an IndexedDB directory without modifying it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scan-doubao-'))
  try {
    const path = join(root, 'Default', 'IndexedDB', 'chrome_doubao-chat_0.indexeddb.leveldb')
    await mkdir(path, { recursive: true })
    const raw = await readFile(resolve('tests/fixtures/chat-import-reader/doubao.leveldb-log'))
    const file = join(path, '000001.log')
    await writeFile(file, raw)
    const result = await shared.scanDiscover({ format: 'doubao', path: root })
    expect(result.warnings).toEqual([])
    expect(result.sessions.map(row => row.sessionId).sort()).toEqual(['conv-1', 'conv-2'])
    expect(result.sessions.every(row => row.sourcePath === path)).toBe(true)
    expect(await readFile(file)).toEqual(raw)
  } finally { await removeTemp(root) }
})

it('cancellation does not destroy another caller sharing the scan', async () => {
  const input = { format: 'codex', path: resolve('tests/fixtures/chat-import-reader/codex-simple.jsonl') }
  const controller = new AbortController()
  const cancelled = shared.scanDiscover(input, controller.signal)
  const other = shared.scanDiscover(input)
  controller.abort(new Error('cancelled'))
  await expect(cancelled).rejects.toThrow('cancelled')
  expect((await other).sessions.length).toBeGreaterThan(0)
})

it('persists each scan, answers a cold start from the saved snapshot, and rescans the same result', async () => {
  const fixture = await readFile(resolve('tests/fixtures/chat-import-reader', 'codex-simple.jsonl'))
  const dir = await mkdtemp(join(tmpdir(), 'scan-persist-'))
  const path = join(dir, 'codex-simple.jsonl')
  try {
    await writeFile(path, fixture)
    const saved = new Map<string, unknown>()
    const store = { load: (key: string) => saved.get(key) as never, save: async (key: string, value: unknown) => { saved.set(key, value) } }
    scanner.usePersistence(store)
    const first = await scanner.scanDiscover({ format: 'codex', path })
    await vi.waitFor(() => expect(saved.get(JSON.stringify(['codex', path]))).toEqual(first))
    // Same worker, probe cache warm: a second scan of the unchanged file gives the same rows.
    scanner.dispose()
    scanner = new LocalConversationScanner()
    const stale = { sessions: [{ ...first.sessions[0]!, title: 'from last run' }], warnings: [] }
    saved.set(JSON.stringify(['codex', path]), stale)
    scanner.usePersistence(store)
    expect(await scanner.scanDiscover({ format: 'codex', path })).toEqual(stale)
    await vi.waitFor(async () => expect(await scanner.scanDiscover({ format: 'codex', path })).toEqual(first))
    expect(await scanner.scanDiscover({ format: 'codex', path })).toEqual(first)
  } finally { await removeTemp(dir) }
})

it('keeps per-file probes across workers: an unchanged file is not reread, a changed one is', async () => {
  const fixture = await readFile(resolve('tests/fixtures/chat-import-reader', 'codex-simple.jsonl'))
  const dir = await mkdtemp(join(tmpdir(), 'scan-probes-'))
  const path = join(dir, 'codex-simple.jsonl')
  const key = JSON.stringify(['codex', path])
  try {
    await writeFile(path, fixture)
    const probes = new Map<string, unknown[]>()
    const saves = vi.fn(async (name: string, rows: readonly unknown[]) => { probes.set(name, [...rows]) })
    // No snapshots, so every new scanner really scans; only the probes carry over.
    const store = { load: () => undefined, save: async () => {}, loadProbes: (name: string) => probes.get(name) as never, saveProbes: saves }
    scanner.usePersistence(store)
    const first = await scanner.scanDiscover({ format: 'codex', path })
    await vi.waitFor(() => expect(saves).toHaveBeenCalledTimes(1))
    expect(probes.get(key)?.map(row => (row as unknown[])[0])).toEqual([path])

    // A new worker seeded with a probe whose metadata we changed: the scan answers from it.
    const title = first.sessions[0]!.title!
    probes.set(key, JSON.parse(JSON.stringify(probes.get(key)).replaceAll(JSON.stringify(title), JSON.stringify('from probe'))))
    scanner.dispose()
    scanner = new LocalConversationScanner()
    scanner.usePersistence(store)
    expect((await scanner.scanDiscover({ format: 'codex', path })).sessions[0]!.title).toBe('from probe')
    // Nothing changed since the seed, so nothing is written back.
    expect(saves).toHaveBeenCalledTimes(1)

    // The file changes: its fingerprint no longer matches, so it is read again and the row replaced.
    await writeFile(path, Buffer.concat([fixture, Buffer.from('\n')]))
    scanner.dispose()
    scanner = new LocalConversationScanner()
    scanner.usePersistence(store)
    expect((await scanner.scanDiscover({ format: 'codex', path })).sessions[0]!.title).toBe(title)
    await vi.waitFor(() => expect(saves).toHaveBeenCalledTimes(2))
    expect(JSON.stringify(probes.get(key))).not.toContain('from probe')
  } finally { await removeTemp(dir) }
})
