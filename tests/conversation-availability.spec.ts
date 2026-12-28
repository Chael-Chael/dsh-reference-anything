import { afterEach, expect, it } from 'vitest'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConversationAvailability } from '../src/conversation-availability.ts'
import { DatabaseSync } from 'node:sqlite'

const caches: ConversationAvailability[] = []
const dirs: string[] = []
afterEach(async () => {
  for (const cache of caches.splice(0)) cache.dispose()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
async function setup(format: string, raw: string) {
  const dir = await mkdtemp(join(tmpdir(), 'ref-availability-')); dirs.push(dir)
  const path = join(dir, 'session.json')
  await writeFile(path, raw)
  const cache = new ConversationAvailability(); caches.push(cache)
  return { cache, target: { format, path, sessionId: 'sample' } }
}
it.each([
  ['gemini', { sessionId: 'sample', messages: [] }],
  ['continue', { sessionId: 'sample', history: [] }],
  ['codex', { type: 'session_meta', payload: { id: 'sample' } }],
  ['openclaw', { type: 'session', id: 'sample', version: 3 }],
  ['pi', { type: 'session', id: 'sample', version: 3 }],
  ['chatgpt', [{ id: 'sample', mapping: {} }]],
])('hides confirmed empty %s after background validation', async (format, record) => {
  const { cache, target } = await setup(format, JSON.stringify(record))
  expect(await cache.visible(target)).toBe(true)
  await expect.poll(() => cache.visible(target), { timeout: 5000 }).toBe(false)
})
it('restores visibility when a previously empty source changes', async () => {
  const { cache, target } = await setup('gemini', JSON.stringify({ sessionId: 'sample', messages: [] }))
  await expect.poll(() => cache.visible(target), { timeout: 5000 }).toBe(false)
  await writeFile(target.path, JSON.stringify({ sessionId: 'sample', messages: [{ type: 'user', content: [{ text: 'hello' }] }] }))
  expect(await cache.visible(target)).toBe(true)
})
it('keeps corrupt and unsupported records visible after probing', async () => {
  for (const [format, raw] of [['gemini', '{broken'], ['unsupported', '{}']] as const) {
    const { cache, target } = await setup(format, raw)
    await cache.visible(target)
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(await cache.visible(target)).toBe(true)
  }
})
it('hides a missing body and restores it when recreated', async () => {
  const { cache, target } = await setup('gemini', '')
  await rm(target.path)
  await expect.poll(() => cache.visible(target), { timeout: 5000 }).toBe(false)
  await writeFile(target.path, '{broken')
  expect(await cache.visible(target)).toBe(true)
})

it('keeps nonempty unrecognized messages visible instead of treating parser loss as empty', async () => {
  const { cache, target } = await setup('gemini', JSON.stringify({ sessionId: 'sample', messages: [{ type: 'future-message', content: [{ image: 'data' }] }] }))
  await cache.visible(target)
  await new Promise(resolve => setTimeout(resolve, 500))
  expect(await cache.visible(target)).toBe(true)
})

it.each(['opencode', 'mimocode', 'kilocode', 'teleagent', 'zcode', 'hermes', 'goose', 'crush'])('checks empty %s database sessions without reading unrelated messages', async format => {
  const dir = await mkdtemp(join(tmpdir(), 'ref-empty-db-')); dirs.push(dir)
  const path = join(dir, 'sessions.db')
  const plural = ['hermes', 'goose', 'crush'].includes(format)
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE ${plural ? 'sessions' : 'session'} (id TEXT); CREATE TABLE ${plural ? 'messages' : 'message'} (session_id TEXT); INSERT INTO ${plural ? 'sessions' : 'session'} VALUES ('sample');`)
  db.close()
  const cache = new ConversationAvailability(); caches.push(cache)
  await expect.poll(() => cache.visible({ format, path, sessionId: 'sample' }), { timeout: 4000 }).toBe(false)
})

it('looks each file up once per listing and sees changes in the next one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ref-pass-')); dirs.push(dir)
  const cache = new ConversationAvailability(); caches.push(cache)
  const ids = [1, 2, 3].map(n => `0f3a7c1e-1111-4222-8333-00000000000${n}`)
  const targets: Parameters<ConversationAvailability['visible']>[0][] = []
  for (const [index, id] of ids.entries()) {
    const day = join(dir, 'sessions', '2026', '11', `1${index}`); await mkdir(day, { recursive: true })
    const path = join(day, `rollout-2026-11-1${index}T10-00-00-${id}.jsonl`)
    await writeFile(path, `${JSON.stringify({ type: 'session_meta', payload: { id } })}\n`)
    targets.push({ format: 'codex', path, sessionId: id })
  }
  await expect.poll(async () => { const seen = []; for (const target of targets) seen.push(await cache.visible(target)); return seen }, { timeout: 8000 }).toEqual([false, false, false])
  const entries = [...(cache as unknown as { cache: Map<string, { dependencies: [string, string][] }> }).cache.values()]
  const all = entries.flatMap(entry => entry.dependencies)
  // Every session depends on the date folders of all of them; equal records are one object.
  expect(new Set(all).size).toBe(new Set(all.map(row => row.join('\0'))).size)
  expect(new Set(all).size).toBeLessThan(all.length)
  const pass = new Map()
  for (const target of targets) expect(await cache.visible(target, pass)).toBe(false)
  expect(pass.size).toBe(new Set(all.map(([path]) => path)).size)
  await writeFile(targets[0]!.path, `${JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] } })}\n`)
  expect(await cache.visible(targets[0]!, new Map())).toBe(true)
})
