import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeVerdict, codexVerdict, STALE_MS, turnInProgress } from '../src/sources/local-agent/progress.ts'
import { CACHE_ENTRIES, createWatcher } from '../src/coherence/watch.ts'
import { rebuildLedger, type LedgerMessage } from '../src/coherence/ledger.ts'
import { itemFingerprints } from '../src/coherence/address.ts'
import { defineReferenceSource, referenceError, type ReferenceDocItem } from '../src/reference-source.ts'

const signal = new AbortController().signal
const call = { budget: 16_384, signal, cwd: process.cwd() }

function notes(store: { records: ReferenceDocItem[]; probe?: string; loads: number; off?: boolean; probes: number }, withProbe = true) {
  return defineReferenceSource({
    source: 'notes',
    async check() { if (store.off) throw referenceError('SOURCE_DISABLED', 'off') },
    async load() { store.loads++; return { title: 'T', content: store.records } },
    ...(withProbe ? { async probe() { store.probes++; return store.probe } } : {}),
  })
}

describe('watcher cache', () => {
  const store = (): { records: ReferenceDocItem[]; probe?: string; loads: number; off?: boolean; probes: number } =>
    ({ records: [{ role: 'user', text: 'q', human: true }, { role: 'assistant', text: 'a' }], probe: 'p1', loads: 0, probes: 0 })

  it('does not reload while the probe is unchanged, and reloads when it changes', async () => {
    const s = store(), plugin = notes(s), watcher = createWatcher()
    for (let i = 0; i < 5; i++) expect((await watcher.records(plugin, 'doc', call)).cached).toBe(i > 0)
    expect(s.loads).toBe(1)
    expect(s.probes).toBe(5)
    s.probe = 'p2'; s.records = [...s.records, { role: 'user', text: 'again', human: true }]
    const next = await watcher.records(plugin, 'doc', call)
    expect(next).toMatchObject({ cached: false })
    expect(next.records.items).toHaveLength(3)
    expect(s.loads).toBe(2)
  })

  it('reloads every time when the source has no probe, or its probe says nothing', async () => {
    const s = store(), watcher = createWatcher()
    const plain = notes(s, false)
    await watcher.records(plain, 'doc', call); await watcher.records(plain, 'doc', call)
    expect(s.loads).toBe(2)
    expect(watcher.size).toBe(0)
    delete s.probe
    const silent = notes(s)
    await watcher.records(silent, 'doc', call); await watcher.records(silent, 'doc', call)
    expect(s.loads).toBe(4)
  })

  it('rechecks the source\'s switch on every call, cached or not', async () => {
    const s = store(), plugin = notes(s), watcher = createWatcher()
    await watcher.records(plugin, 'doc', call)
    s.off = true
    await expect(watcher.records(plugin, 'doc', call)).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
    expect(s.loads).toBe(1)
  })

  it('keeps a bounded number of objects', async () => {
    const watcher = createWatcher()
    for (let i = 0; i < CACHE_ENTRIES + 5; i++) { const s = store(); s.probe = `p${i}`; await watcher.records(notes(s), `doc-${i}`, call) }
    expect(watcher.size).toBe(CACHE_ENTRIES)
  })

  it('observe compares with what the reader read, skips what it cannot read, and does not reload an unchanged source', async () => {
    const s = store(), plugin = notes(s), watcher = createWatcher()
    const items = itemFingerprints([{ n: 1, text: 'q' }, { n: 2, text: 'a' }])
    const messages: LedgerMessage[] = [{ role: 'user', source: { kind: 'reference-anything', form: 'recall', references: [{ source: 'notes', id: 'doc', total: 2, items }] } }]
    const ledger = rebuildLedger(messages)
    const registry = { plugin: (source: string) => source === 'notes' ? plugin : undefined, assertPluginGranted: async () => {} }
    for (let i = 0; i < 3; i++) {
      const [seen] = await watcher.observe(registry, undefined, ledger, messages, signal, process.cwd())
      expect(seen!.report.deltas).toEqual([])
    }
    expect(s.loads).toBe(1)
    s.probe = 'p2'; s.records = [s.records[0]!, { role: 'assistant', text: 'a, revised' }]
    const [after] = await watcher.observe(registry, undefined, ledger, messages, signal, process.cwd())
    expect(after!.report.deltas.map(d => d.n)).toEqual([2])
    const denied = { ...registry, assertPluginGranted: async () => { throw referenceError('UNAUTHORIZED', 'no') } }
    expect(await watcher.observe(denied, undefined, ledger, messages, signal, process.cwd())).toEqual([])
    s.off = true
    expect(await watcher.observe(registry, undefined, ledger, messages, signal, process.cwd())).toEqual([])
  })
})

describe('turn verdicts from field names', () => {
  const codex = (...kinds: string[]) => kinds.map(kind => ({ type: 'event_msg', payload: { type: kind } }))
  it('Codex: the latest of task_started, task_complete and turn_aborted decides', () => {
    expect(codexVerdict(codex('task_started'))).toBe(true)
    expect(codexVerdict(codex('task_started', 'task_complete'))).toBe(false)
    expect(codexVerdict(codex('task_started', 'task_complete', 'task_started', 'token_count'))).toBe(true)
    expect(codexVerdict(codex('task_started', 'turn_aborted'))).toBe(false)
    expect(codexVerdict(codex('token_count'))).toBeUndefined()
    expect(codexVerdict([{ type: 'response_item', payload: { type: 'task_started' } }, 'junk', null])).toBeUndefined()
  })

  const assistant = (stop_reason: string | null | undefined, extra: object = {}) => ({ type: 'assistant', message: { ...(stop_reason === undefined ? {} : { stop_reason }) }, ...extra })
  it('Claude Code: the newest user or assistant entry decides; a closed reply ends the turn', () => {
    expect(claudeVerdict([assistant('end_turn')])).toBe(false)
    expect(claudeVerdict([assistant('stop_sequence'), { type: 'system' }, { type: 'last-prompt' }])).toBe(false)
    expect(claudeVerdict([assistant('tool_use')])).toBe(true)
    expect(claudeVerdict([assistant(null)])).toBe(true)
    expect(claudeVerdict([assistant(undefined)])).toBe(true)
    expect(claudeVerdict([assistant('end_turn'), { type: 'user', message: { content: 'next' } }])).toBe(true)
    expect(claudeVerdict([{ type: 'summary' }])).toBeUndefined()
  })

  it('Claude Code: sidechains and meta entries do not count', () => {
    expect(claudeVerdict([assistant('end_turn'), assistant('tool_use', { isSidechain: true })])).toBe(false)
    expect(claudeVerdict([assistant('end_turn'), { type: 'user', isMeta: true }])).toBe(false)
  })
})

describe('turnInProgress reads the tail of a file', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'progress-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
  const jsonl = (...rows: unknown[]) => rows.map(row => JSON.stringify(row)).join('\n') + '\n'
  const ev = (type: string) => ({ type: 'event_msg', payload: { type } })

  it('decides from the end even when the file is far larger than the tail window', async () => {
    const filler = Array.from({ length: 3000 }, (_, i) => ({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: 'x'.repeat(100) + i }] } }))
    const file = join(dir, 'a.jsonl')
    await writeFile(file, jsonl(ev('task_started'), ...filler, ev('task_started')))
    expect(await turnInProgress(file, 'codex')).toBe(true)
    await writeFile(file, jsonl(ev('task_started'), ...filler, ev('task_complete')))
    expect(await turnInProgress(file, 'codex')).toBe(false)
  })

  it('looks further back when the tail holds nothing that decides, and ignores a half-written last line', async () => {
    const file = join(dir, 'b.jsonl')
    const filler = Array.from({ length: 1500 }, (_, i) => ({ type: 'response_item', payload: { n: i, pad: 'y'.repeat(100) } }))
    await writeFile(file, jsonl(ev('task_started'), ...filler) + '{"type":"event_msg","payload":{"typ')
    expect(await turnInProgress(file, 'codex')).toBe(true)
  })

  it('treats a file nobody touched for a long time as finished', async () => {
    const file = join(dir, 'c.jsonl')
    await writeFile(file, jsonl(ev('task_started')))
    expect(await turnInProgress(file, 'codex')).toBe(true)
    const old = new Date(Date.now() - STALE_MS - 60_000)
    await utimes(file, old, old)
    expect(await turnInProgress(file, 'codex')).toBe(false)
    expect(await turnInProgress(file, 'codex', old.getTime() + 1000)).toBe(true)
  })

  it('reads Claude Code logs', async () => {
    const file = join(dir, 'd.jsonl')
    await writeFile(file, jsonl({ type: 'user', message: { content: 'hi' } }, { type: 'assistant', message: { stop_reason: 'tool_use', content: [] } }, { type: 'attachment' }))
    expect(await turnInProgress(file, 'claude-code')).toBe(true)
    await writeFile(file, jsonl({ type: 'user', message: { content: 'hi' } }, { type: 'assistant', message: { stop_reason: 'end_turn', content: [] } }, { type: 'system', subtype: 'stop_hook_summary' }))
    expect(await turnInProgress(file, 'claude-code')).toBe(false)
  })
})

describe('watching respects grants', () => {
  it('never takes the "same working directory needs no @" shortcut, which scans directories', async () => {
    const { Context } = await import('@deepseek-ai/cordis')
    const { default: ReferenceRuntime } = await import('../src/index.ts')
    const ctx = new Context()
    await ctx.plugin(ReferenceRuntime, {})
    let asked = 0
    const store = { records: [{ role: 'user' as const, text: 'q', human: true }], probe: 'p', loads: 0, probes: 0 }
    const base = notes(store)
    ctx.references.registerPlugin({ ...base, async ungated() { asked++; return true } })
    const items = itemFingerprints([{ n: 1, text: 'q' }])
    const messages: LedgerMessage[] = [{ role: 'user', source: { kind: 'reference-anything', form: 'recall', references: [{ source: 'notes', id: 'doc', total: 1, items }] } }]
    const ledger = rebuildLedger(messages)
    const session = { id: 'reader', header: {}, snapshotEvents: () => [] } as never
    expect(await createWatcher().observe(ctx.references, session, ledger, messages, signal, process.cwd())).toEqual([])
    expect(asked).toBe(0)
    ctx.references.grantPlugin('reader', 'notes', 'doc')
    expect(await createWatcher().observe(ctx.references, session, ledger, messages, signal, process.cwd())).toHaveLength(1)
  })
})
