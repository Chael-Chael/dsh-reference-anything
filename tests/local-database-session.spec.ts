import { DatabaseSync } from 'node:sqlite'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { readLocalConversation } from '../src/local-conversation-reader.ts'
import { removeTemp } from './helpers/temp.ts'

const dirs: string[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) await removeTemp(dir) })

const sessionRow = (sql: string, id: string, parent: string | null = null) => ({ $id: id, ...(sql.includes('$parent') ? { $parent: parent } : {}) })
const text = (id: number) => JSON.stringify([{ type: 'text', text: `hello-${id}`, data: { text: `hello-${id}` } }])
/** One user message per session; `s1` is a child of `s0` where the format reads child sessions. */
const databases: Record<string, { format: string; schema: string; session: string; message: string[]; row(id: number): string }> = {
  opencode: { format: 'opencode',
    schema: 'CREATE TABLE session (id TEXT, title TEXT, directory TEXT, time_created INTEGER, model TEXT, parent_id TEXT); CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT); CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)',
    session: "INSERT INTO session VALUES ($id, 'Title', '/work', 1, '{}', $parent)",
    message: [`INSERT INTO message VALUES ($id, $id, 1, '{"role":"user"}')`, 'INSERT INTO part VALUES ($id, $id, $id, 1, $data)'],
    row: id => JSON.stringify({ type: 'text', text: `hello-${id}` }) },
  kilocode: { format: 'kilocode',
    schema: 'CREATE TABLE session (id TEXT, title TEXT, directory TEXT, time_created INTEGER, model TEXT, parent_id TEXT, time_archived INTEGER); CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT); CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)',
    session: "INSERT INTO session VALUES ($id, 'Title', '/work', 1, '{}', NULL, NULL)",
    message: [`INSERT INTO message VALUES ($id, $id, 1, '{"role":"user"}')`, 'INSERT INTO part VALUES ($id, $id, $id, 1, $data)'],
    row: id => JSON.stringify({ type: 'text', text: `hello-${id}` }) },
  zcode: { format: 'zcode',
    schema: 'CREATE TABLE session (id TEXT, title TEXT, directory TEXT, parent_id TEXT, time_updated INTEGER); CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT); CREATE TABLE part (id TEXT, message_id TEXT, time_created INTEGER, data TEXT)',
    session: "INSERT INTO session VALUES ($id, 'Title', '/work', NULL, 1)",
    message: [`INSERT INTO message VALUES ($id, $id, 1, '{"role":"user"}')`, 'INSERT INTO part VALUES ($id, $id, 1, $data)'],
    row: id => JSON.stringify({ type: 'text', text: `hello-${id}` }) },
  zed: { format: 'zed',
    schema: 'CREATE TABLE threads (id TEXT, summary TEXT, updated_at TEXT, data_type TEXT, data BLOB)',
    session: "INSERT INTO threads VALUES ($id, 'Title', '2026-01-01T00:00:00Z', 'json', '{}')",
    message: ['UPDATE threads SET data = $data WHERE id = $id'],
    row: id => JSON.stringify({ version: '0.3.0', messages: [{ User: { id: 'u', content: [{ Text: `hello-${id}` }] } }] }) },
  'opencode session_v2': { format: 'opencode',
    schema: 'CREATE TABLE session_v2 (id TEXT, title TEXT, directory TEXT, time_created INTEGER, model TEXT, parent_id TEXT); CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT)',
    session: "INSERT INTO session_v2 VALUES ($id, 'Title', '/work', 1, '{}', $parent)",
    message: ["INSERT INTO session_message VALUES ($id, $id, 'user', 1, 1, $data)"],
    row: id => JSON.stringify({ text: `hello-${id}` }) },
  goose: { format: 'goose',
    schema: 'CREATE TABLE sessions (id TEXT, name TEXT, session_type TEXT, working_dir TEXT, updated_at TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content_json TEXT)',
    session: "INSERT INTO sessions VALUES ($id, 'Title', 'user', '/work', '2026-01-01')",
    message: ["INSERT INTO messages VALUES (NULL, $id, 'user', $data)"], row: text },
  crush: { format: 'crush',
    schema: 'CREATE TABLE sessions (id TEXT, parent_session_id TEXT, title TEXT, updated_at INTEGER, created_at INTEGER, summary_message_id TEXT, prompt_tokens INTEGER); CREATE TABLE messages (id TEXT, session_id TEXT, role TEXT, parts TEXT, created_at INTEGER, is_summary_message INTEGER, finished_at INTEGER); CREATE TABLE read_files (path TEXT)',
    session: "INSERT INTO sessions VALUES ($id, NULL, 'Title', 1700000000, 1700000000, NULL, 1)",
    message: ["INSERT INTO messages VALUES ($id, $id, 'user', $data, 1700000000, 0, 1700000000)"], row: text },
  'opencowork legacy tables': { format: 'opencowork',
    schema: 'CREATE TABLE sessions (id TEXT, title TEXT, working_folder TEXT, created_at INTEGER, updated_at INTEGER); CREATE TABLE messages (id TEXT, session_id TEXT, role TEXT, content TEXT, sort_order INTEGER, created_at INTEGER)',
    session: "INSERT INTO sessions VALUES ($id, 'Title', '/work', 1700000000000, 1700000000000)",
    message: ["INSERT INTO messages VALUES ($id, $id, 'user', $data, 1, 1700000000000)"], row: text },
  'opencowork next tables': { format: 'opencowork',
    schema: 'CREATE TABLE sessions (id TEXT, title TEXT, workspace_id TEXT, root_path_at_creation TEXT, created_at INTEGER, updated_at INTEGER); CREATE TABLE messages (id TEXT, session_id TEXT, role TEXT, parts TEXT, ordinal INTEGER, created_at INTEGER)',
    session: "INSERT INTO sessions VALUES ($id, 'Title', 'w', '/work', 1700000000000, 1700000000000)",
    message: ["INSERT INTO messages VALUES ($id, $id, 'user', $data, 1, 1700000000000)"], row: text },
  hermes: { format: 'hermes',
    schema: 'CREATE TABLE sessions (id TEXT, title TEXT, parent_session_id TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp INTEGER)',
    session: "INSERT INTO sessions VALUES ($id, 'Title', $parent)",
    message: ["INSERT INTO messages VALUES (NULL, $id, 'user', $data, 1700000000)"], row: text },
}

async function create(kind: string, sessions: number, broken = -1): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ref-db-session-')); dirs.push(dir)
  const { schema, session, message, row } = databases[kind]!, path = join(dir, 'history.db')
  const db = new DatabaseSync(path)
  try {
    db.exec(schema)
    // One commit for all rows: a commit per row timed out on the slow disks of Windows CI.
    db.exec('BEGIN')
    const add = db.prepare(session), body = message.map(sql => db.prepare(sql))
    for (let id = 0; id < sessions; id++) {
      add.run(sessionRow(session, `s${id}`, id === 1 ? 's0' : null))
      for (const [index, insert] of body.entries()) insert.run(index === body.length - 1 ? { $id: `s${id}`, $data: id === broken ? '{broken' : row(id) } : { $id: `s${id}` })
    }
    db.exec('COMMIT')
  } finally { db.close() }
  return path
}
const read = (kind: string, path: string, sessionId: string, revision?: string) =>
  readLocalConversation({ format: databases[kind]!.format, path, sessionId, limit: 20, detail: 'full', structured: true, ...(revision ? { revision } : {}) }) as Promise<{ revision: string }>

it.each(Object.keys(databases))('reads one %s session without parsing the others', async kind => {
  const parses = async (sessions: number) => {
    const path = await create(kind, sessions), parse = vi.spyOn(JSON, 'parse')
    const page = JSON.stringify(await read(kind, path, 's1'))
    const calls = parse.mock.calls.length
    parse.mockRestore()
    expect(page).toContain('hello-1'); expect(page).not.toContain('hello-0')
    return calls
  }
  expect(await parses(40)).toBe(await parses(2))
})

it.each(['opencode', 'opencode session_v2', 'kilocode'])('a malformed row fails only its own %s session', async kind => {
  const path = await create(kind, 4, 2)
  expect(JSON.stringify(await read(kind, path, 's3'))).toContain('hello-3')
  await expect(read(kind, path, 's2')).rejects.toThrow(SyntaxError)
})

it('still refuses the child and archived Kilo Code sessions', async () => {
  const path = await create('kilocode', 4), db = new DatabaseSync(path)
  try { db.exec("UPDATE session SET parent_id = 's0' WHERE id = 's1'; UPDATE session SET time_archived = 5 WHERE id = 's2'") } finally { db.close() }
  for (const id of ['s1', 's2']) await expect(read('kilocode', path, id)).rejects.toThrow('Conversation could not be read')
  expect(JSON.stringify(await read('kilocode', path, 's3'))).toContain('hello-3')
})

it.each(Object.keys(databases))('keeps missing, locked and changed %s databases failing', async kind => {
  const path = await create(kind, 3), first = await read(kind, path, 's2')
  await expect(read(kind, path, 'missing')).rejects.toThrow('Conversation could not be read')
  const other = new DatabaseSync(path)
  try {
    other.exec('BEGIN EXCLUSIVE')
    await expect(read(kind, path, 's2')).rejects.toThrow()
    other.exec('ROLLBACK')
    expect((await read(kind, path, 's2', first.revision)).revision).toBe(first.revision)
    const { session } = databases[kind]!
    other.prepare(session).run(sessionRow(session, 'later'))
  } finally { other.close() }
  await expect(read(kind, path, 's2', first.revision)).rejects.toThrow('Conversation changed')
})
