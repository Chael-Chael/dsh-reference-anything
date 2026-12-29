import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import ReferenceRuntime from '../src/index.ts'
import { LocalAgentService } from '../src/sources/local-agent/index.ts'
import { localReferencePlugin } from '../src/sources/local-agent/reference.ts'
import * as tool from '../src/tool.ts'
import { ALL_LOCAL_AGENTS, type LocalAgent } from '../src/wire.ts'
import { removeTemp } from './helpers/temp.ts'

const uuid = '0a1b2c3d-1111-4222-8333-444455556666'
const at = '2026-01-01T00:00:00.000Z', ms = Date.parse(at)
type Build = (dir: string) => Promise<void>
const put = async (path: string, body: string | Buffer) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, body) }
const jsonl = (...rows: unknown[]) => rows.map(row => JSON.stringify(row)).join('\n') + '\n'
const file = (path: string, body: string | Buffer): Build => dir => put(join(dir, path), body)
const files = (all: Record<string, string>): Build => async dir => { for (const [path, body] of Object.entries(all)) await put(join(dir, path), body) }
const fixture = (path: string, name: string): Build => async dir => put(join(dir, path), await readFile(resolve('tests/fixtures/chat-import-reader', name)))
const database = (path: string, fill: (db: DatabaseSync) => void): Build => async dir => {
  await mkdir(dirname(join(dir, path)), { recursive: true })
  const db = new DatabaseSync(join(dir, path))
  try { fill(db) } finally { db.close() }
}
const claudeRows = (extra: object = {}) => jsonl({ type: 'user', sessionId: uuid, timestamp: at, message: { role: 'user', content: 'hello' }, ...extra }, { type: 'assistant', sessionId: uuid, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: 'reply' }] } })
const buddyRows = jsonl({ id: 'u1', type: 'message', role: 'user', sessionId: uuid, content: [{ type: 'input_text', text: 'hello' }] }, { id: 'a1', type: 'message', role: 'assistant', sessionId: uuid, content: [{ type: 'output_text', text: 'reply' }] })
const jcodeSession = (extra: object) => JSON.stringify({ ...extra, title: null, short_name: 'ant', created_at: at, updated_at: at, working_dir: '/work', messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }, { role: 'assistant', timestamp: at, content: [{ type: 'text', text: 'reply' }] }] })
const piRows = jsonl({ type: 'session', version: 3, id: uuid, timestamp: at, cwd: '/work' }, { type: 'message', id: 'u1', parentId: null, timestamp: at, message: { role: 'user', content: [{ type: 'text', text: 'hello' }] } }, { type: 'message', id: 'a1', parentId: 'u1', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: 'reply' }] } })
const opencodeDb = (path: string) => database(path, db => db.exec(`
  CREATE TABLE session (id TEXT, title TEXT, directory TEXT, time_created INTEGER, time_updated INTEGER, model TEXT, parent_id TEXT, time_archived INTEGER);
  CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
  CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
  INSERT INTO session VALUES ('${uuid}', 'Title', '/work', 1, 1, '{}', NULL, NULL);
  INSERT INTO message VALUES ('m', '${uuid}', 1, '{"role":"user"}');
  INSERT INTO part VALUES ('p', 'm', '${uuid}', 1, '{"type":"text","text":"hello"}')`))
const dshRows = (version: number) => Buffer.concat([
  { type: 'session', id: uuid, version, createdAt: ms }, { type: 'turn/start', seq: 0, time: ms, data: { turn: 1 } }, { type: 'step/start', seq: 1, time: ms, data: { turn: 1, step: 1 } },
  { type: 'user/message', seq: 2, time: ms, data: { role: 'user', content: [{ type: 'text', text: 'hello' }] } },
  { type: 'assistant/message', seq: 3, time: ms, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'reply' }] } } },
  { type: 'step/end', seq: 4, data: { turn: 1, step: 1 } }, { type: 'turn/end', seq: 5, data: { turn: 1 } },
].map(row => zstdCompressSync(JSON.stringify(row) + '\n')))
const codexMessage = (role: string, text: string) => ({ type: 'response_item', timestamp: at, payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } })
const openCoWork = (layout: 'legacy' | 'next', ids: readonly string[], text = 'hello') => (db: DatabaseSync) => {
  db.exec(layout === 'legacy'
    ? 'CREATE TABLE sessions (id TEXT, title TEXT, working_folder TEXT, created_at INTEGER, updated_at INTEGER); CREATE TABLE messages (id TEXT, session_id TEXT, role TEXT, content TEXT, sort_order INTEGER, created_at INTEGER)'
    : 'CREATE TABLE sessions (id TEXT, title TEXT, workspace_id TEXT, root_path_at_creation TEXT, created_at INTEGER, updated_at INTEGER); CREATE TABLE messages (id TEXT, session_id TEXT, role TEXT, parts TEXT, ordinal INTEGER, created_at INTEGER)')
  for (const id of ids) {
    db.prepare(`INSERT INTO sessions VALUES (?, 'Title', ${layout === 'legacy' ? "'/work'" : "'w', '/work'"}, ?, ?)`).run(id, ms, ms)
    db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, 1, ?)').run(`m-${id}`, id, 'user', JSON.stringify([{ type: 'text', text: `${text} from ${id}` }]), ms)
  }
}

/** One or more on-disk shapes per Agent, named as the Agent names them. Some are only scanned below their own folder name. */
const shapes: ReadonlyArray<readonly [label: string, agent: LocalAgent, build: Build, scanned: string]> = ([
  ['Claude Code', 'claude-code', file(`work/${uuid}.jsonl`, claudeRows())],
  ['Codex', 'codex', file(`2026/01/01/rollout-2026-01-01T00-00-00-${uuid}.jsonl`, jsonl({ type: 'session_meta', timestamp: at, payload: { id: uuid, timestamp: at, cwd: '/work' } }, codexMessage('user', 'hello'), codexMessage('assistant', 'reply')))],
  ['Cursor', 'cursor', fixture(`work/agent-transcripts/${uuid}/${uuid}.jsonl`, 'cursor-simple.jsonl')],
  ['Qoder', 'qoder', file(`.qoder/projects/work/${uuid}.jsonl`, claudeRows()), '.qoder/projects'],
  ['Reasonix project', 'reasonix', fixture('projects/work/sessions/20260101.jsonl', 'reasonix-v1.jsonl')],
  ['Reasonix desktop', 'reasonix', fixture('desktop-20260101.jsonl', 'reasonix-v1.jsonl')],
  ['OpenClaw', 'openclaw', file(`agents/main/sessions/${uuid}.jsonl`, jsonl({ type: 'session', id: uuid, timestamp: at, cwd: '/work' }, { type: 'message', id: 'u1', message: { role: 'user', content: 'hello' } }, { type: 'message', id: 'a1', message: { role: 'assistant', content: 'reply' } }))],
  ['Kimi', 'kimi', file(`work/${uuid}/wire.jsonl`, jsonl({ timestamp: 1767225600, message: { type: 'TurnBegin', payload: { user_input: 'hello' } } }, { message: { type: 'TextPart', payload: { text: 'reply' } } }, { message: { type: 'TurnEnd', payload: {} } }))],
  ['Grok Build', 'grokbuild', files({ [`work/${uuid}/summary.json`]: JSON.stringify({ info: { id: uuid, cwd: '/work' }, created_at: at }), [`work/${uuid}/chat_history.jsonl`]: jsonl({ type: 'user', content: 'hello' }, { type: 'assistant', content: 'reply' }) })],
  ['Hermes database', 'hermes', database('state.db', db => db.exec(`CREATE TABLE sessions (id TEXT, title TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp INTEGER); INSERT INTO sessions VALUES ('${uuid}', 'Title'); INSERT INTO messages VALUES (NULL, '${uuid}', 'user', 'hello', 1767225600)`))],
  ['Hermes transcript with a header', 'hermes', file('sessions/20260101_000000_ab12cd.jsonl', jsonl({ type: 'session', id: uuid, title: 'Title' }, { role: 'user', content: 'hello' }, { role: 'assistant', content: 'reply' }))],
  ['Gemini CLI', 'gemini-cli', file('work/chats/session-2026-01-01T00-00-0a1b2c3d.json', JSON.stringify({ sessionId: uuid, projectHash: 'work', startTime: at, lastUpdated: at, messages: [{ id: 'u1', timestamp: at, type: 'user', content: [{ text: 'hello' }] }, { id: 'a1', timestamp: at, type: 'gemini', content: 'reply' }] }))],
  ['Pi', 'pi', file(`--work--/2026-01-01T00-00-00-000Z_${uuid}.jsonl`, piRows)],
  ['OpenCode', 'opencode', opencodeDb('opencode.db')],
  ['OpenCode newer tables', 'opencode', database('opencode.db', db => db.exec(`CREATE TABLE session_v2 (id TEXT, title TEXT, directory TEXT, time_created INTEGER, model TEXT, parent_id TEXT); CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT); INSERT INTO session_v2 VALUES ('${uuid}', 'Title', '/work', 1, '{}', NULL); INSERT INTO session_message VALUES ('m', '${uuid}', 'user', 1, 1, '{"text":"hello"}')`))],
  ['MiMo Code', 'mimocode', opencodeDb('mimocode.db')],
  ['ZCode', 'zcode', opencodeDb('db.sqlite')],
  ['Antigravity', 'antigravity', files({ [`conversations/${uuid}.db`]: '', [`brain/${uuid}/.system_generated/logs/transcript.jsonl`]: jsonl({ step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', status: 'DONE', created_at: at, content: 'hello' }, { step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'reply' }) })],
  ['Kilo Code', 'kilocode', opencodeDb('kilo.db')],
  ['ChatGPT export', 'chatgpt', file('conversations.json', JSON.stringify([{ id: uuid, title: 'Title', create_time: 1767225600, mapping: { u: { id: 'u', message: { id: 'u', author: { role: 'user' }, content: { content_type: 'text', parts: ['hello'] } }, parent: null, children: ['a'] }, a: { id: 'a', message: { id: 'a', author: { role: 'assistant' }, content: { content_type: 'text', parts: ['reply'] } }, parent: 'u', children: [] } } }]))],
  ['WorkBuddy', 'workbuddy', file(`.workbuddy/projects/work/${uuid}.jsonl`, buddyRows), '.workbuddy/projects'],
  ['Qwen Code', 'qwen', file(`.qwenworkcn/projects/work/${uuid}.jsonl`, claudeRows({ humanInput: { text: 'hello', mode: 'prompt' } })), '.qwenworkcn/projects'],
  ['Continue', 'continue', files({ [`${uuid}.json`]: JSON.stringify({ sessionId: uuid, title: 'Title', history: [{ message: { role: 'user', content: 'hello' } }, { message: { role: 'assistant', content: 'reply' } }] }), 'sessions.json': JSON.stringify([{ sessionId: uuid, title: 'Title', dateCreated: String(ms) }]) })],
  ['Cline', 'cline', file(`${uuid}/${uuid}.messages.json`, JSON.stringify({ version: 1, sessionId: uuid, agent: 'lead', messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }, { role: 'assistant', content: [{ type: 'text', text: 'reply' }] }] }))],
  ['Cline extension', 'cline', file('tasks/1767225600000/api_conversation_history.json', JSON.stringify([{ role: 'user', content: [{ type: 'text', text: 'hello' }] }, { role: 'assistant', content: [{ type: 'text', text: 'reply' }] }]))],
  ['Goose', 'goose', database('sessions.db', db => db.exec(`CREATE TABLE sessions (id TEXT, name TEXT, session_type TEXT, working_dir TEXT, updated_at TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content_json TEXT, created_timestamp INTEGER); INSERT INTO sessions VALUES ('20260101_1', 'Title', 'user', '/work', '2026-01-01 00:00:00'); INSERT INTO messages VALUES (1, '20260101_1', 'user', '[{"type":"text","text":"hello"}]', 1767225600)`))],
  ['DSH', 'dsh', file(`work/${uuid}/session.jsonl.zstd`, dshRows(3))],
  ['DSH4', 'dsh4', file(`work/${uuid}/session.v4.jsonl.zstd`, dshRows(4))],
  ['Zed', 'zed', database('threads.db', db => { db.exec('CREATE TABLE threads (id TEXT, summary TEXT, updated_at TEXT, data_type TEXT, data BLOB)'); db.prepare("INSERT INTO threads VALUES (?, 'Title', ?, 'zstd', ?)").run(uuid, at, zstdCompressSync(JSON.stringify({ version: '0.3.0', messages: [{ User: { id: 'u', content: [{ Text: 'hello' }] } }] }))) })],
  ['Crush', 'crush', database('crush.db', db => db.exec(`CREATE TABLE sessions (id TEXT, parent_session_id TEXT, title TEXT, updated_at INTEGER, created_at INTEGER, summary_message_id TEXT, prompt_tokens INTEGER); CREATE TABLE messages (id TEXT, session_id TEXT, role TEXT, parts TEXT, created_at INTEGER, is_summary_message INTEGER, finished_at INTEGER); CREATE TABLE read_files (session_id TEXT, path TEXT); INSERT INTO sessions VALUES ('${uuid}', NULL, 'Title', 1767225600, 1767225600, NULL, 1); INSERT INTO messages VALUES ('m', '${uuid}', 'user', '[{"type":"text","data":{"text":"hello"}}]', 1767225600, 0, 1767225600)`))],
  ['TeleAgent', 'teleagent', opencodeDb('users/account/teleagent.db')],
  ['Trae Work', 'trae', database('workspaceStorage/work/state.vscdb', db => { db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)'); db.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('memento/icube-ai-agent-storage', JSON.stringify({ list: [{ sessionId: uuid, title: 'Title', messages: [{ role: 'user', content: 'hello' }] }] })) })],
  ['Mistral Vibe', 'vibe', files({ 'session_20260101_000000_0a1b2c3d/meta.json': JSON.stringify({ session_id: uuid, title: 'Title', start_time: at }), 'session_20260101_000000_0a1b2c3d/messages.jsonl': jsonl({ role: 'user', content: 'hello' }, { role: 'assistant', content: 'reply' }) })],
  ['oh-my-pi', 'omp', file(`work/2026-01-01T00-00-00-000Z_${uuid}.jsonl`, piRows)],
  ['Copilot VS Code', 'copilot-vscode', fixture('workspaceStorage/work/chatSessions/sample.json', 'copilot-vscode.json')],
  ['Copilot CLI', 'copilot-cli', fixture('session-state/11111111-2222-3333-4444-555555555555/events.jsonl', 'copilot-cli.jsonl')],
  ['Doubao', 'doubao', fixture('Default/IndexedDB/chrome_doubao-chat_0.indexeddb.leveldb/000001.log', 'doubao.leveldb-log')],
  ['CodeBuddy Code', 'codebuddy', file(`.codebuddy/projects/work/${uuid}.jsonl`, buddyRows), '.codebuddy/projects'],
  ['CodeArts', 'codearts', files({ [`20260101-0a1b2c3d/${uuid}/meta.json`]: JSON.stringify({ session_id: uuid, title: 'Title', working_directory: '/work', created_at: at, updated_at: at }), [`20260101-0a1b2c3d/${uuid}/history.jsonl`]: jsonl({ id: 'u1', role: 'User', content: { SinglePart: { Text: { id: 'p1', text: 'hello' } } }, timestamp: at }, { id: 'a1', role: 'Assistant', content: { SinglePart: { Text: { id: 'p2', text: 'reply' } } }, timestamp: at }) })],
  ['openCoWork legacy tables', 'opencowork', database('data.db', openCoWork('legacy', [uuid]))],
  ['openCoWork next tables', 'opencowork', database('data/nextcowork.db', openCoWork('next', [uuid]))],
  ['Cherry Studio', 'cherrystudio', file(`CherryStudio/Data/Agents/.claude/projects/work/${uuid}.jsonl`, claudeRows()), 'CherryStudio/Data/Agents/.claude/projects'],
  ['Cherry Studio older folder', 'cherrystudio', file(`CherryStudio/.claude/projects/work/${uuid}.jsonl`, claudeRows()), 'CherryStudio/.claude/projects'],
  ['jcode', 'jcode', file(`.jcode/sessions/session_ant_1_ab.json`, jcodeSession({ id: uuid })), '.jcode/sessions'],
  ['jcode, no id inside', 'jcode', file(`.jcode/sessions/session_ant_1_ab.json`, jcodeSession({})), '.jcode/sessions'],
  // No id inside the file: the list falls back to the file or folder name. Codex, Continue and Copilot CLI do not list such files.
  ['OpenClaw, no id inside', 'openclaw', file(`agents/main/sessions/${uuid}.jsonl`, jsonl({ type: 'message', message: { role: 'user', content: 'hello' } }, { type: 'message', message: { role: 'assistant', content: 'reply' } }))],
  ['Grok Build, no id inside', 'grokbuild', files({ [`work/${uuid}/summary.json`]: JSON.stringify({ created_at: at }), [`work/${uuid}/chat_history.jsonl`]: jsonl({ type: 'user', content: 'hello' }, { type: 'assistant', content: 'reply' }) })],
  ['Hermes transcript, no id inside', 'hermes', file('sessions/20260101_000000_ab12cd.jsonl', jsonl({ role: 'user', content: 'hello' }, { role: 'assistant', content: 'reply' }))],
  ['Gemini CLI, no id inside', 'gemini-cli', file('work/chats/session-sample.json', JSON.stringify({ startTime: at, messages: [{ id: 'u1', timestamp: at, type: 'user', content: [{ text: 'hello' }] }, { id: 'a1', timestamp: at, type: 'gemini', content: 'reply' }] }))],
  ['Pi, no id inside', 'pi', file('work/20260101_sample.jsonl', piRows.replaceAll(`"id":"${uuid}",`, ''))],
  ['oh-my-pi, no id inside', 'omp', file('work/20260101_sample.jsonl', piRows.replaceAll(`"id":"${uuid}",`, ''))],
  ['WorkBuddy, no id inside', 'workbuddy', file(`.workbuddy/projects/work/${uuid}.jsonl`, buddyRows.replaceAll(`"sessionId":"${uuid}",`, '')), '.workbuddy/projects'],
  ['CodeBuddy Code, no id inside', 'codebuddy', file(`.codebuddy/projects/work/${uuid}.jsonl`, buddyRows.replaceAll(`"sessionId":"${uuid}",`, '')), '.codebuddy/projects'],
  ['Qwen Code, no id inside', 'qwen', file(`.qwenworkcn/projects/work/${uuid}.jsonl`, claudeRows({ humanInput: { text: 'hello', mode: 'prompt' } }).replaceAll(`"sessionId":"${uuid}",`, '')), '.qwenworkcn/projects'],
  ['Mistral Vibe, no id inside', 'vibe', file('session_20260101_000000_0a1b2c3d/messages.jsonl', jsonl({ role: 'user', content: 'hello' }, { role: 'assistant', content: 'reply' }))],
  ['CodeArts, no id inside', 'codearts', file(`20260101-0a1b2c3d/${uuid}/history.jsonl`, jsonl({ id: 'u1', role: 'User', content: { SinglePart: { Text: { id: 'p1', text: 'hello' } } }, timestamp: at }, { id: 'a1', role: 'Assistant', content: { SinglePart: { Text: { id: 'p2', text: 'reply' } } }, timestamp: at }))],
] as Array<[string, LocalAgent, Build, string?]>).map(([label, agent, build, scanned = '.']) => [label, agent, build, scanned] as const)

/** Shapes whose listed id the reader still refuses: the parser invents an id instead of the file or folder name. */
const refused = new Set(['Grok Build', 'Hermes transcript', 'Gemini CLI', 'oh-my-pi', 'Qwen Code', 'Mistral Vibe', 'CodeArts'].map(name => `${name}, no id inside`))

let root: string, service: LocalAgentService, ctx: Context, agent: Agent
const stop = () => { service.conversationAvailability.dispose(); service.scanner.dispose() }
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'local-listed-'))
  // An empty home: only the directory of each case holds sessions, never the ones on this machine.
  for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) vi.stubEnv(name, join(root, 'home'))
  for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GROK_HOME', 'DSH_HOME', 'VIBE_HOME', 'CODEARTS_HOME', 'CLINE_DIR', 'CLINE_DATA_DIR', 'COPILOT_HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME']) vi.stubEnv(name, undefined)
  expect(homedir()).toBe(join(root, 'home'))
  await start()
})
/** A new service has scanned nothing yet; a running one reuses a scan for 30 seconds. */
async function start() {
  ctx = new Context()
  await ctx.plugin(ReferenceRuntime, {})
  service = new LocalAgentService(ctx, { scope: 'all' })
  ctx.references.registerPlugin(localReferencePlugin(ctx))
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  await ctx.plugin(tool, {})
  agent = { session: Session.create(SessionId('local-listed')), options: { provider: 'test', model: 'test' } } as Agent
}
afterAll(async () => {
  stop(); vi.unstubAllEnvs()
  await removeTemp(root)
})

const call = async (args: Record<string, unknown>): Promise<{ error?: string; items?: { id: string }[]; content?: { text: string }[] }> => {
  const result = await ctx.tools.execute({ agent, signal: new AbortController().signal, callId: 't' as never, name: 'reference', arguments: JSON.parse(JSON.stringify({ source: 'local', ...args })) })
  const text = result.content.map(row => row.type === 'text' ? row.text : '').join('\n')
  if (result.isError) return { error: JSON.parse(text.replace(/^Error: /u, '')).code as string }
  return result.value as { items?: { id: string }[]; content?: { text: string }[] }
}
const use = async (kind: LocalAgent, dir: string) => { await service.preferences.update({ ...service.preferences.get(), enabledAgents: [kind], agentDirectories: { [kind]: dir } }) }
const list = async (kind: LocalAgent) => ((await call({ op: 'list', args: { agent: kind } })).items ?? []).map(row => row.id)
const read = async (id: string) => {
  ctx.references.grantPlugin(String(agent.session.id), 'local', id)
  const page = await call({ id, op: 'read', args: {} })
  return page.error ?? page.content!.map(row => row.text).join('\n')
}

it('has at least one shape for every supported Agent', () => {
  expect([...new Set(shapes.map(([, kind]) => kind))].sort()).toEqual([...ALL_LOCAL_AGENTS].sort())
})

it.each(shapes)('reads every id the list gives for %s', async (label, kind, build, scanned) => {
  const dir = join(root, label.replaceAll(' ', '-'))
  await build(dir)
  await use(kind, join(dir, scanned))
  const ids = await list(kind)
  expect(ids.length).toBeGreaterThan(0)
  const failed = /^[A-Z_]+$/u
  for (const id of ids) expect([id, await read(id)]).toEqual([id, refused.has(label) ? 'NOT_FOUND' : expect.not.stringMatching(failed)])
})

it('opens the openCoWork session of the listed database when both generations hold the same id', async () => {
  const home = join(root, 'home'), dir = join(root, 'both')
  const all = async (base: string, legacy: string, next: string, name: string) => {
    await database(legacy, openCoWork('legacy', ['s1', 'legacy-s1', 'next-s1'], `${name} legacy`))(base)
    await database(next, openCoWork('next', ['s1', 'legacy-s1', 'next-s1'], `${name} next`))(base)
  }
  await all(home, '.open-cowork/data.db', '.next-cowork/data/nextcowork.db', 'default')
  await all(dir, 'data.db', 'data/nextcowork.db', 'custom')
  stop(); await start()
  await use('opencowork', dir)
  // These exact ids are in saved chats and grants.
  const expected = Object.fromEntries([['opencowork:data.db', 'default legacy'], ['opencowork@next-cowork:nextcowork.db', 'default next'],
    ['opencowork@custom:data.db', 'custom legacy'], ['opencowork@custom:data/nextcowork.db', 'custom next']]
    .flatMap(([database, text]) => ['s1', 'legacy-s1', 'next-s1'].map(id => [`${database}#${id}`, `${text} from ${id}`])))
  expect((await list('opencowork')).sort()).toEqual(Object.keys(expected).sort())
  for (const [id, text] of Object.entries(expected)) expect([id, await read(id)]).toEqual([id, text])
  // A removed database is not replaced by the other generation.
  await removeTemp(join(home, '.open-cowork')); await removeTemp(join(dir, 'data.db'))
  for (const id of ['opencowork:data.db#s1', 'opencowork@custom:data.db#s1']) expect(await read(id)).toMatch(/^[A-Z_]+$/u)
  expect(await read('opencowork@next-cowork:nextcowork.db#s1')).toBe('default next from s1')
})

it('keeps the source switch and allowed folders for openCoWork', async () => {
  const dir = join(root, 'openCoWork-legacy-tables'), id = `opencowork@custom:data.db#${uuid}`
  await use('opencowork', dir)
  expect(await read(id)).toBe(`hello from ${uuid}`)
  await service.preferences.update({ ...service.preferences.get(), enabledAgents: [] })
  expect(await read(id)).toBe('SOURCE_DISABLED')
  await use('opencowork', join(root, 'both'))
  expect(await read(id)).toMatch(/^[A-Z_]+$/u)
})
