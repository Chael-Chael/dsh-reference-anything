import { DatabaseSync } from 'node:sqlite'
import { existsSync, statSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ReferenceRuntime from '../src/index.ts'
import { localReferencePlugin } from '../src/sources/local-agent/reference.ts'
import * as tool from '../src/tool.ts'

const id = 'opencode:opencode.db#s1'
let root: string, path: string, wal: string, ctx: Context, agent: Agent, writer: DatabaseSync | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'local-wal-'))
  path = join(root, 'opencode.db'); wal = path + '-wal'
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE session (id TEXT, title TEXT, directory TEXT, time_created INTEGER, model TEXT, parent_id TEXT);
    CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
    INSERT INTO session VALUES ('s1', 'Title', '/work', 1, '{}', NULL), ('s2', 'Other', '/work', 2, '{}', NULL)`)
  for (let n = 1; n <= 3; n++) add(db, 's1', n)
  db.close()
  ctx = new Context()
  await ctx.plugin(ReferenceRuntime, {})
  ctx.provide('referenceLocalAgents', {
    preferences: { get: () => ({ enabledAgents: ['opencode'], agentDirectories: {} }) },
    namedRoots: () => [{ path: root }],
    referenceDirectory: async () => ({ items: [], warnings: [] }),
    discoveryPolicy: () => ({ roots: [{ kind: 'opencode', path: root }], scope: 'all' }),
  })
  ctx.references.registerPlugin(localReferencePlugin(ctx))
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  await ctx.plugin(tool, {})
  agent = { session: Session.create(SessionId('local-wal')), options: { provider: 'test', model: 'test' } } as Agent
  ctx.references.grantPlugin(String(agent.session.id), 'local', id)
})
afterEach(async () => { vi.restoreAllMocks(); writer?.close(); writer = undefined; await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }) })

const add = (db: DatabaseSync, session: string, n: number) => {
  db.prepare("INSERT INTO message VALUES (?, ?, ?, ?)").run(`m${n}`, session, n, JSON.stringify({ role: 'user' }))
  db.prepare("INSERT INTO part VALUES (?, ?, ?, ?, ?)").run(`p${n}`, `m${n}`, session, n, JSON.stringify({ type: 'text', text: `message ${n}` }))
}
/** Commits a message to another session, so only the file versions can tell; an open writer leaves it in `-wal`, a closed one moves it into the database file. */
const write = (keepOpen: boolean) => {
  writer = new DatabaseSync(path); add(writer, 's2', 4)
  if (!keepOpen) { writer.close(); writer = undefined }
}
const read = async (next?: string) => {
  const result = await ctx.tools.execute({ agent, signal: new AbortController().signal, callId: 't' as never, name: 'reference',
    arguments: { source: 'local', id, op: 'read', args: { limit: 1, ...(next ? { next } : {}) } } })
  const text = result.content.map(row => row.type === 'text' ? row.text : '').join('\n')
  if (result.isError) return { code: JSON.parse(text.replace(/^Error: /u, '')).code as string }
  const page = result.value as { content: { n: number }[]; next: string }
  return { shown: page.content.map(item => item.n), next: page.next }
}

it('reads a cleanly closed WAL database the first time and keeps its next page', async () => {
  expect(existsSync(wal)).toBe(false)
  const first = await read()
  expect(first.shown).toEqual([1])
  expect(statSync(wal).size).toBe(0) // left behind by reading
  expect((await read(first.next)).shown).toEqual([2])
  await rm(wal)
  expect((await read(first.next)).shown).toEqual([2])
})

it.each([['still in -wal', true], ['already in the database file', false]])('refuses the next page after a write that is %s', async (_where, keepOpen) => {
  const first = await read(), before = statSync(path).mtimeMs
  expect(first.shown).toEqual([1])
  write(keepOpen)
  if (keepOpen) { expect(statSync(wal).size).toBeGreaterThan(0); expect(statSync(path).mtimeMs).toBe(before) }
  expect((await read(first.next)).code).toBe('REVISION_CHANGED')
  expect((await read()).shown).toEqual([1])
})

it.each([['still in -wal', true], ['already in the database file', false]])('refuses a read during which a write lands that is %s', async (_where, keepOpen) => {
  const close = DatabaseSync.prototype.close
  const spy = vi.spyOn(DatabaseSync.prototype, 'close').mockImplementationOnce(function (this: DatabaseSync) { close.call(this); write(keepOpen) })
  expect((await read()).code).toBe('REVISION_CHANGED')
  expect(spy).toHaveBeenCalled()
  expect((await read()).shown).toEqual([1])
})
