import { localLocatorId } from '../src/local-locator.ts'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Domain, DomainSpec, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ReferenceRuntime from '../src/index.ts'
import { readLocalConversation } from '../src/local-conversation-reader.ts'
import * as localAgent from '../src/sources/local-agent/index.ts'
import { LOCAL_AGENT_SOURCE_ID } from '../src/sources/local-agent/index.ts'
import type { Config } from '../src/sources/local-agent/index.ts'
import type { ReferenceSnapshot, ReferenceSummary } from '../src/types.ts'
import { encodeReferenceUri } from '../src/uri.ts'

// The real reader, wrapped so one test can act while a read is running.
vi.mock('../src/local-conversation-reader.ts', async original => {
  const real = await original<typeof import('../src/local-conversation-reader.ts')>()
  return { ...real, readLocalConversation: vi.fn(real.readLocalConversation) }
})

/** Wide enough for every fixture here; clamping has its own test. */
const WINDOW = { limit: 100 }

/** In-memory stand-in for one domain table. */
class Table<V> implements KvTable<string, V> {
  private readonly data = new Map<string, V>()
  get(key: string): V | undefined { return this.data.get(key) }
  entries(): IterableIterator<[string, V]> { return new Map(this.data).entries() }
  keys(): IterableIterator<string> { return new Map(this.data).keys() }
  get size(): number { return this.data.size }
  async put(key: string, value: V): Promise<void> { this.data.set(key, value) }
  async delete(key: string): Promise<boolean> { return this.data.delete(key) }
  async update(key: string, fn: (value: V) => V): Promise<V> {
    const next = fn(this.data.get(key)!)
    this.data.set(key, next)
    return next
  }
}

/**
 * A storage facility backed by maps.
 *
 * The real one needs a storage hub and a backend, neither of which is a
 * dependency of this package.
 */
function memoryStorage(): { open(spec: DomainSpec): Promise<Domain<DomainSpec>> } {
  const open = new Set<string>()
  return {
    open(spec: DomainSpec) {
      if (open.has(spec.name)) throw new Error(`already-open: ${spec.name}`)
      open.add(spec.name)
      const tables = new Map<string, Table<unknown>>()
      return Promise.resolve({
        name: spec.name,
        table(name: string) {
          let table = tables.get(name)
          if (table === undefined) { table = new Table(); tables.set(name, table) }
          return table
        },
        async close() { open.delete(spec.name) },
      } as unknown as Domain<DomainSpec>)
    },
  }
}

let root: string
let outside: string
let claudeRoot: string
let codexRoot: string
let databaseRoot: string

/** A Claude Code session: `pairs` exchanges, then the title record it re-emits. */
function claudeTranscript(pairs: number, options: { cwd: string; title?: string; session?: string }): string {
  const lines: string[] = []
  for (let index = 0; index < pairs; index += 1) {
    lines.push(JSON.stringify({
      type: 'user',
      uuid: `u${index}`,
      sessionId: options.session ?? 'session',
      cwd: options.cwd,
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      message: { role: 'user', content: `prompt ${index}` },
    }))
    // Two records for one reply, so the merge rule is exercised by every fixture.
    lines.push(JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: `reply ${index}` }] },
    }))
    lines.push(JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] },
    }))
  }
  if (options.title !== undefined) lines.push(JSON.stringify({ type: 'ai-title', aiTitle: options.title }))
  return `${lines.join('\n')}\n`
}

/** A Codex rollout with its session_meta header. */
function codexTranscript(pairs: number, options: { cwd: string; prompt: string }): string {
  const lines = [JSON.stringify({
    timestamp: '2026-01-01T00:00:00.000Z',
    type: 'session_meta',
    payload: { id: 'codex-session', cwd: options.cwd, timestamp: '2026-01-01T00:00:00.000Z' },
  })]
  for (let index = 0; index < pairs; index += 1) {
    lines.push(JSON.stringify({
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: index === 0 ? options.prompt : `follow up ${index}` }] },
    }))
    lines.push(JSON.stringify({
      type: 'response_item',
      payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: `codex reply ${index}` }] },
    }))
  }
  return `${lines.join('\n')}\n`
}

/** One opencode database holding two conversations. */
function writeDatabase(): void {
  const db = new DatabaseSync(join(databaseRoot, 'opencode.db'))
  // One transaction: a commit per row is slow on Windows runners.
  db.exec(`begin;
    create table session(id text, title text, directory text, time_created int, time_updated int, parent_id text);
    create table message(id text, session_id text, time_created int, data text);
    create table part(id text, message_id text, session_id text, time_created int, data text)`)
  for (const key of ['a', 'b']) {
    db.prepare('insert into session values (?,?,?,?,?,null)').run(`ses_${key}`, `Session ${key}`, '/w/app', 1, 2)
    db.prepare('insert into message values (?,?,?,?)').run(`m_${key}`, `ses_${key}`, 1, '{"role":"user"}')
    db.prepare('insert into part values (?,?,?,?,?)').run(`p_${key}`, `m_${key}`, `ses_${key}`, 1, JSON.stringify({ type: 'text', text: `question in ${key}` }))
  }
  db.exec('commit')
  db.close()
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-agent-root-'))
  outside = await mkdtemp(join(tmpdir(), 'dsh-agent-outside-'))
  claudeRoot = join(root, 'claude')
  codexRoot = join(root, 'codex')
  databaseRoot = join(root, 'database')
  await mkdir(join(claudeRoot, 'project-a'), { recursive: true })
  await mkdir(codexRoot, { recursive: true })
  await mkdir(databaseRoot, { recursive: true })
  await writeFile(
    join(claudeRoot, 'project-a', 'session.jsonl'),
    claudeTranscript(3, { cwd: '/w/app', title: 'Cache design' }),
    'utf8',
  )
  await writeFile(
    join(codexRoot, 'rollout-1.jsonl'),
    codexTranscript(2, { cwd: '/w/app', prompt: 'wire up the parser' }),
    'utf8',
  )
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

/**
 * Mount the runtime and the source over the fixture roots.
 *
 * `agents: []` is deliberate: the defaults point at the developer's own
 * `~/.claude` and `~/.codex`, and a suite that reads those is neither fast nor
 * the same twice. For the same reason the real scanner here only answers for
 * an explicit path, never for its built-in locations.
 */
async function mount(over: Config & Record<string, unknown> = {}, enabledAgents?: readonly string[]): Promise<{ ctx: Context; dispose: () => Promise<void> }> {
  const ctx = new Context()
  ctx.provide('storageDomain', memoryStorage())
  await ctx.plugin(ReferenceRuntime, {})
  const fiber = await ctx.plugin(localAgent, {
    agents: [],
    extraRoots: [{ kind: 'claude-code', path: claudeRoot }, { kind: 'codex', path: codexRoot }, { kind: 'opencode', path: databaseRoot }],
    ...over,
  })
  const { scanner } = ctx.referenceLocalAgents
  const scan = scanner.scanDiscover.bind(scanner)
  vi.spyOn(scanner, 'scanDiscover').mockImplementation(async (input, signal) => input.path ? scan(input, signal) : { sessions: [], warnings: [] })
  if (enabledAgents !== undefined) await ctx.referenceLocalAgents.preferences.update({ ...ctx.referenceLocalAgents.preferences.get(), enabledAgents } as never)
  return { ctx, dispose: () => fiber.dispose() }
}

/** `<agent>/<file name>` of each listed conversation, in listing order. */
const files = (rows: readonly ReferenceSummary[]) => rows.map(row => `${row.provider}/${row.origin!.split(/[\\/]/).pop()!}`)

const CLAUDE_REF = { source: LOCAL_AGENT_SOURCE_ID, id: 'claude-code:project-a/session.jsonl' }

function texts(snapshot: ReferenceSnapshot): string[] {
  return snapshot.body.items.map(item => item.text)
}

describe('discovery', () => {
  it('keeps healthy discovered sessions when another provider warns or throws', async () => {
    const { ctx, dispose } = await mount({}, ['codex', 'trae', 'kimi'])
    const service = ctx.get('referenceLocalAgents')!
    vi.spyOn(service.scanner, 'scanDiscover').mockImplementation(async input => {
      if (input.format === 'kimi') throw new Error('scanner failed')
      if (input.format === 'trae') return { sessions: [], warnings: [{ format: 'trae', target: 'fixture', error: 'broken source' }] }
      return { sessions: [{ format: 'codex', sessionId: 'healthy', sourcePath: join(codexRoot, 'rollout-1.jsonl'), title: 'healthy session' }], warnings: [] }
    })
    try {
      const found = await service.list('', 10)
      expect(found.map(row => row.label)).toEqual(['healthy session'])
      vi.mocked(service.scanner.scanDiscover).mockRejectedValue(new Error('all broken'))
      await expect(service.list('', 10)).rejects.toThrow('all broken')
    } finally { await dispose() }
  })
  it('creates independent locators for every supported discovered source', async () => {
    const { ctx, dispose } = await mount()
    try {
      const service = ctx.get('referenceLocalAgents')!
      const id = await service.referenceForDiscovered('claude-code', join(claudeRoot, 'project-a', 'session.jsonl'), 's')
      expect(id).toContain('claude-code:chat-import:')
      expect(texts(await service.read({ source: LOCAL_AGENT_SOURCE_ID, id: id! }, WINDOW)).join(' ')).toContain('prompt 0')
      expect(await service.referenceForDiscovered('trae', '/selected/session.db', 's')).toContain('trae:chat-import:')
      expect(await service.referenceForDiscovered('unsupported', '/selected/file', 's')).toBeUndefined()
    } finally { await dispose() }
  })
  it('filters disabled Agents at the ReferenceSource boundary before applying limit', async () => {
    const { ctx, dispose } = await mount({}, ['codex'])
    expect(files(await ctx.references.list('', 1))).toEqual(['Codex/rollout-1.jsonl'])
    // A previous task grant cannot override the current source switch.
    ctx.references.grant('task-existing', CLAUDE_REF)
    await expect(ctx.references.read(CLAUDE_REF, WINDOW)).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
    await dispose()
  })

  it('lists the configured roots, names their Agent and reads what it lists', async () => {
    const { ctx, dispose } = await mount()
    const found = await ctx.references.list('', 10)
    expect(files(found).sort()).toEqual(['Claude Code/session.jsonl', 'Codex/rollout-1.jsonl'])
    expect(found.find(row => row.provider === 'Claude Code')?.label).toBe('Cache design')
    for (const row of found) expect((await ctx.references.read(row.ref, WINDOW)).body.items.length).toBeGreaterThan(0)
    expect(await ctx.references.list('', 1)).toHaveLength(1)
    await dispose()
  })

  it('lists only this workspace under the workspace scope', async () => {
    await writeFile(join(claudeRoot, 'project-a', 'here.jsonl'), claudeTranscript(1, { cwd: process.cwd(), title: 'Local work', session: 'here' }), 'utf8')
    const { ctx, dispose } = await mount({ scope: 'workspace' })
    expect((await ctx.references.list('', 10)).map(entry => entry.label)).toEqual(['Local work'])
    expect(files(await ctx.referenceLocalAgents.listForWorkspace('', 10, '/w/app')).sort()).toEqual(['Claude Code/session.jsonl', 'Codex/rollout-1.jsonl'])
    await dispose()
  })

  it('leaves out the locations of database-backed Agents when sqlite is off', async () => {
    const off = await mount({ agents: ['codex', 'zcode'], sqlite: false })
    expect(new Set(off.ctx.referenceLocalAgents.discoveryPolicy().roots.map(row => row.kind))).toEqual(new Set(['codex', 'claude-code']))
    await off.dispose()
    const on = await mount({ agents: ['codex', 'zcode'] })
    expect(new Set(on.ctx.referenceLocalAgents.discoveryPolicy().roots.map(row => row.kind))).toEqual(new Set(['codex', 'zcode', 'claude-code', 'opencode']))
    await on.dispose()
  })
})

describe('a config written for the removed parser', () => {
  /** Every key the last release shipped in cordis.patch.yml, plus the option itself. */
  const OLD_CONFIG = {
    discovery: 'builtin', maxTranscripts: 200, maxScanBytes: 33554432, headLines: 40, tailLines: 20, maxProbeBytes: 2097152, maxLineBytes: 1048576,
    directoryTtlMs: 5000, includeThinking: false, toolCalls: 'full', includeSidechains: false, stripEnvironmentPreamble: true, maxSessionRecords: 2000,
  }
  async function warnings(over: Record<string, unknown>): Promise<string[]> {
    const ctx = new Context()
    const seen: string[] = []
    // The level DSH's own log output uses.
    ctx.logger.exporter({ levels: { default: 2 }, export: message => { seen.push(JSON.stringify(message)) } })
    ctx.provide('storageDomain', memoryStorage())
    await ctx.plugin(ReferenceRuntime, {})
    const fiber = await ctx.plugin(localAgent, { agents: [], extraRoots: [{ kind: 'codex', path: codexRoot }], ...over } as Config)
    await fiber.dispose()
    return seen.filter(message => message.includes('discovery'))
  }

  it('loads, uses the scanner and says so once', async () => {
    expect(await warnings(OLD_CONFIG)).toEqual([expect.stringContaining("discovery: 'builtin' was removed; using the bundled scanner")])
    const { ctx, dispose } = await mount(OLD_CONFIG)
    expect(files(await ctx.references.list('', 10)).sort()).toEqual(['Claude Code/session.jsonl', 'Codex/rollout-1.jsonl'])
    expect(ctx.referenceLocalAgents.scanner.scanDiscover).toHaveBeenCalled()
    await dispose()
  })

  it('says nothing for a config that used the default', async () => {
    expect(await warnings({ ...OLD_CONFIG, discovery: 'scanner' })).toEqual([])
    expect(await warnings({})).toEqual([])
  })
})

describe('references saved with the removed parser', () => {
  const read = (ctx: Context, id: string, window = {}) => ctx.references.read({ source: LOCAL_AGENT_SOURCE_ID, id }, { ...WINDOW, ...window })

  it('still read the same conversation', async () => {
    writeDatabase()
    await mkdir(join(codexRoot, '2026', '01'), { recursive: true })
    await writeFile(join(codexRoot, '2026', '01', 'rollout-2.jsonl'), codexTranscript(1, { cwd: '/w/app', prompt: 'nested prompt' }), 'utf8')
    const { ctx, dispose } = await mount()
    const claude = await read(ctx, CLAUDE_REF.id)
    expect(claude.origin).toBe(join(claudeRoot, 'project-a', 'session.jsonl'))
    expect(texts(claude).join(' ')).toMatch(/prompt 0.*reply 0.*prompt 2.*reply 2/s)
    expect(texts(await read(ctx, 'codex:rollout-1.jsonl'))[0]).toContain('wire up the parser')
    expect(texts(await read(ctx, 'codex:2026/01/rollout-2.jsonl'))[0]).toContain('nested prompt')
    expect(texts(await read(ctx, 'opencode:opencode.db#ses_a'))).toEqual(['question in a'])
    expect(texts(await read(ctx, 'opencode:opencode.db#ses_b'))).toEqual(['question in b'])
    await dispose()
  })

  it('look only in the configured locations, in their order', async () => {
    const second = join(root, 'codex-two')
    await mkdir(second)
    await writeFile(join(second, 'rollout-1.jsonl'), codexTranscript(1, { cwd: '/w/app', prompt: 'the other copy' }), 'utf8')
    await writeFile(join(second, 'only-here.jsonl'), codexTranscript(1, { cwd: '/w/app', prompt: 'second location' }), 'utf8')
    const { ctx, dispose } = await mount({ extraRoots: [{ kind: 'codex', path: codexRoot }, { kind: 'codex', path: second }] })
    expect(texts(await read(ctx, 'codex:rollout-1.jsonl'))[0]).toContain('wire up the parser')
    expect(texts(await read(ctx, 'codex:only-here.jsonl'))[0]).toContain('second location')
    await expect(read(ctx, CLAUDE_REF.id)).rejects.toMatchObject({ code: 'REFERENCE_NOT_FOUND' })
    await dispose()
  })

  it('keep the read limit and page with a fresh cursor', async () => {
    const { ctx, dispose } = await mount({ maxReadTurns: 2 })
    const last = await read(ctx, 'codex:rollout-1.jsonl')
    expect(last.body.items).toHaveLength(2)
    expect(last.body.hasOlder).toBe(true)
    expect(texts(await read(ctx, 'codex:rollout-1.jsonl', { cursor: last.body.nextCursor }))[0]).toContain('wire up the parser')
    await dispose()
  })

  it.each([
    ['a missing transcript', 'claude-code:nope.jsonl', 'REFERENCE_NOT_FOUND'],
    ['no kind', 'session.jsonl', 'REFERENCE_NOT_FOUND'],
    ['an unknown kind', 'unknown:session.jsonl', 'REFERENCE_NOT_FOUND'],
    ['no path', 'codex:', 'REFERENCE_NOT_FOUND'],
    ['a directory', 'claude-code:project-a', 'REFERENCE_NOT_FOUND'],
    ['a database without a conversation', 'opencode:opencode.db', 'REFERENCE_NOT_FOUND'],
    ['a database with an empty conversation', 'opencode:opencode.db#', 'REFERENCE_NOT_FOUND'],
    ['a conversation the database lacks', 'opencode:opencode.db#nope', 'REFERENCE_READ_FAILED'],
    ['a file that parses to nothing', 'codex:junk.jsonl', 'REFERENCE_READ_FAILED'],
    ['.. segments', 'claude-code:../../secret.jsonl', 'REFERENCE_NOT_FOUND'],
  ])('fail with a clear code for %s', async (_label, id, code) => {
    writeDatabase()
    await writeFile(join(codexRoot, 'junk.jsonl'), 'not json\nalso not json\n', 'utf8')
    const { ctx, dispose } = await mount()
    await expect(read(ctx, id)).rejects.toMatchObject({ code })
    await dispose()
  })

  it('refuse a cursor the removed parser issued', async () => {
    const { ctx, dispose } = await mount()
    const old = Buffer.from(JSON.stringify({ v: 1, kind: 'index', size: 10, index: 2 })).toString('base64url')
    for (const cursor of [old, 'not-a-cursor']) {
      await expect(read(ctx, 'codex:rollout-1.jsonl', { cursor })).rejects.toMatchObject({ code: 'REFERENCE_INVALID_CURSOR' })
    }
    await dispose()
  })

  it('check the source switch on every read', async () => {
    const { ctx, dispose } = await mount()
    await expect(read(ctx, 'codex:rollout-1.jsonl')).resolves.toBeDefined()
    const { preferences } = ctx.referenceLocalAgents
    await preferences.update({ ...preferences.get(), enabledAgents: ['claude-code'] })
    await expect(read(ctx, 'codex:rollout-1.jsonl')).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
    await expect(ctx.referenceLocalAgents.importTarget('codex:rollout-1.jsonl')).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
    await dispose()
  })

  it('drop the text when the source is switched off during the read', async () => {
    const { ctx, dispose } = await mount()
    const { preferences } = ctx.referenceLocalAgents
    const parse = vi.mocked(readLocalConversation).getMockImplementation()!
    vi.mocked(readLocalConversation).mockImplementationOnce(async (...args) => {
      const page = await parse(...args)
      await preferences.update({ ...preferences.get(), enabledAgents: ['claude-code'] })
      return page
    })
    await expect(read(ctx, 'codex:rollout-1.jsonl')).rejects.toMatchObject({ code: 'SOURCE_DISABLED' })
    await dispose()
  })

  it('refuse a path that leaves the allowed directory through a link', async () => {
    await writeFile(join(outside, 'secret.jsonl'), codexTranscript(1, { cwd: '/w/app', prompt: 'secret' }), 'utf8')
    // A junction needs no privilege on Windows, so this never has to be skipped.
    await symlink(outside, join(codexRoot, 'link'), 'junction')
    const { ctx, dispose } = await mount()
    await expect(read(ctx, 'codex:link/secret.jsonl')).rejects.toMatchObject({ code: 'ACCESS_DENIED' })
    await expect(ctx.referenceLocalAgents.importTarget('codex:link/secret.jsonl')).rejects.toMatchObject({ code: 'ACCESS_DENIED' })
    // Refused before the file is opened: parsing this one would fail with another code.
    await writeFile(join(outside, 'junk.jsonl'), 'not json\n', 'utf8')
    await expect(read(ctx, 'codex:link/junk.jsonl')).rejects.toMatchObject({ code: 'ACCESS_DENIED' })
    await dispose()
  })

  it.runIf(process.platform === 'win32')('refuse to climb out with Windows separators', async () => {
    await writeFile(join(root, 'secret.jsonl'), codexTranscript(1, { cwd: '/w/app', prompt: 'secret' }), 'utf8')
    const { ctx, dispose } = await mount()
    await expect(read(ctx, 'codex:..\\secret.jsonl')).rejects.toMatchObject({ code: 'ACCESS_DENIED' })
    await dispose()
  })

  it('still name an import target', async () => {
    writeDatabase()
    const { ctx, dispose } = await mount()
    const service = ctx.referenceLocalAgents
    expect(await service.importTarget('codex:rollout-1.jsonl')).toEqual({ format: 'codex', path: await realpath(join(codexRoot, 'rollout-1.jsonl')) })
    expect(await service.importTarget('opencode:opencode.db#ses_a')).toEqual({
      format: 'opencode', path: await realpath(join(databaseRoot, 'opencode.db')), sessionIds: ['ses_a'] })
    await dispose()
  })
})

describe('as a mounted plugin', () => {
  it('restores a pasted readable locator in a different task without the original task mapping', async () => {
    const { ctx, dispose } = await mount()
    try {
      const ref = { source: 'local-agent', id: localLocatorId({source:'claude',path:'C:/history/conversation.jsonl',sessionId:'s'}) }
      const uri = encodeReferenceUri(ref)
      expect(uri).toMatch(/^dsh-local:/)
      const target = Session.create(SessionId('pasted-task'))
      expect(() => ctx.references.assertSessionGranted(target, ref)).not.toThrow()
      target.append('user/message', createUserMessage({
        content: [{ type: 'text', text: `Please read ${uri}` }], source: { kind: 'user' },
      }), { surfaceOp: 'append' })
      const restored = Session.create(target.id, target.snapshotEvents())
      expect(() => ctx.references.assertSessionGranted(restored, ref)).not.toThrow()
      expect(() => ctx.references.assertSessionGranted(Session.create(SessionId('not-pasted')), ref)).not.toThrow()
    } finally { await dispose() }
  })
  it('does not require a task grant for local transcripts', async () => {
    const { ctx, dispose } = await mount()
    expect(() => ctx.references.assertGranted('task-a', CLAUDE_REF))
      .not.toThrow()
    ctx.references.grant('task-a', CLAUDE_REF)
    expect(() => ctx.references.assertGranted('task-a', CLAUDE_REF)).not.toThrow()
    await dispose()
  })

  it('recovers a grant from a URI mentioned in durable task history', async () => {
    const { ctx, dispose } = await mount()
    const localRef={source:'local-agent',id:localLocatorId({source:'claude',path:'C:/history/test.jsonl',sessionId:'s'})}
    const session = Session.create(SessionId('task-history'))
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `read ${encodeReferenceUri(localRef)}` }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const restored = Session.create(session.id, session.snapshotEvents())
    expect(() => ctx.references.assertSessionGranted(restored, localRef)).not.toThrow()
    expect(() => ctx.references.assertGranted('task-history', localRef)).not.toThrow()
    await dispose()
  })

  it('recovers a grant from a URI returned by a tool', async () => {
    const { ctx, dispose } = await mount()
    const localRef={source:'local-agent',id:localLocatorId({source:'claude',path:'C:/history/test.jsonl',sessionId:'s'})}
    const session = Session.create(SessionId('task-tool-result'))
    session.append('tool/result', {
      turn: 1, step: 1,
      message: createToolResultMessage({
        callId: ToolCallId('reference-list'), isError: false,
        content: [{ type: 'text', text: encodeReferenceUri(localRef) }],
      }),
    }, { surfaceOp: 'append' })
    expect(() => ctx.references.assertSessionGranted(session, localRef)).not.toThrow()
    await dispose()
  })

  it('allows an unmentioned local reference while enforcing its source on read', async () => {
    const { ctx, dispose } = await mount()
    const session = Session.create(SessionId('task-no-grant'))
    expect(() => ctx.references.assertSessionGranted(session, CLAUDE_REF))
      .not.toThrow()
    await dispose()
  })

  it('unregisters with its fiber', async () => {
    const { ctx, dispose } = await mount()
    expect(ctx.references.sourceIds()).toContain(LOCAL_AGENT_SOURCE_ID)
    await dispose()
    expect(ctx.references.sourceIds()).not.toContain(LOCAL_AGENT_SOURCE_ID)
  })

  it('refuses to mount with nowhere to look instead of resolving nothing', async () => {
    const ctx = new Context()
    ctx.provide('storageDomain', memoryStorage())
    await ctx.plugin(ReferenceRuntime, {})
    await expect(ctx.plugin(localAgent, { agents: [], extraRoots: [] })).rejects.toThrow(/agents|extraRoots/u)
  })
})
