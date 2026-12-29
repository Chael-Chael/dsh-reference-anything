import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalAgentService } from '../src/sources/local-agent/index.ts'
import { localReferencePlugin } from '../src/sources/local-agent/reference.ts'

let root: string, dir: string, service: LocalAgentService, plugin: ReturnType<typeof localReferencePlugin>
const call = (cwd = '/work/mine') => ({ budget: 16_384, signal: new AbortController().signal, cwd })
const ROWS = 600
const idOf = (index: number) => `claude-code@custom:p/s${index}.jsonl`

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ref-listing-'))
  dir = join(root, 'claude'); await mkdir(join(dir, 'p'), { recursive: true })
  await writeFile(join(dir, 'p', 's7.jsonl'), `${JSON.stringify({ type: 'user', sessionId: 's7', cwd: '/work/mine', message: { role: 'user', content: 'hello' } })}\n`)
  const ctx = new Context()
  service = new LocalAgentService(ctx, { scope: 'all' })
  await service.preferences.update({ ...service.preferences.get(), enabledAgents: ['claude-code'], agentDirectories: { 'claude-code': dir } })
  // Only the custom directory holds rows; the default location answers empty.
  vi.spyOn(service.scanner, 'scanDiscover').mockImplementation(async ({ path }) => ({ warnings: [], sessions: path !== dir ? [] : Array.from({ length: ROWS }, (_, index) => ({
    format: 'claude', sessionId: `s${index}`, sourcePath: join(dir, 'p', `s${index}.jsonl`), title: `Session ${index}`, cwd: index === 7 ? '/work/mine' : '/work/other', lastActiveAt: index,
  })) }))
  plugin = localReferencePlugin(ctx)
})
afterEach(async () => { service.conversationAvailability.dispose(); service.scanner.dispose(); await rm(root, { recursive: true, force: true }) })

describe('listing a large local history', () => {
  it('resolves the scan locations once per Agent, not once per session', async () => {
    vi.spyOn(service.conversationAvailability, 'visible').mockImplementation(async ({ sessionId }) => sessionId !== `s${ROWS - 1}`)
    const roots = vi.spyOn(service, 'namedRoots')
    const page = await plugin.list!(undefined, { limit: 3 }, call())
    expect(page.items.map(row => row.id)).toEqual([idOf(7), idOf(ROWS - 2), idOf(ROWS - 3)])
    expect(roots.mock.calls.length).toBe(1)
  })

  it('decides one session without preparing the others, and only for the same directory', async () => {
    const visible = vi.spyOn(service.conversationAvailability, 'visible').mockResolvedValue(true)
    expect(await plugin.ungated!(idOf(7), call())).toBe(true)
    expect(visible.mock.calls.map(([target]) => target.sessionId)).toEqual(['s7'])
    expect(await plugin.ungated!(idOf(7), call('/work/other'))).toBe(false)
    expect(await plugin.ungated!(idOf(8), call())).toBe(false)
    expect(await plugin.ungated!('claude-code@custom:q/s7.jsonl', call())).toBe(false)
    visible.mockResolvedValue(false)
    expect(await plugin.ungated!(idOf(7), call())).toBe(false)
  })

  it('refuses at once when the Agent is switched off or its directory removed', async () => {
    vi.spyOn(service.conversationAvailability, 'visible').mockResolvedValue(true)
    expect(await plugin.ungated!(idOf(7), call())).toBe(true)
    const settings = service.preferences.get()
    await service.preferences.update({ ...settings, enabledAgents: [] })
    expect(await plugin.ungated!(idOf(7), call())).toBe(false)
    await service.preferences.update({ ...settings, agentDirectories: {} })
    expect(await plugin.ungated!(idOf(7), call())).toBe(false)
  })

  it('stops a cancelled listing between batches', async () => {
    const controller = new AbortController()
    const visible = vi.spyOn(service.conversationAvailability, 'visible').mockImplementation(async () => { controller.abort(new Error('stop')); return true })
    await expect(service.referenceDirectory('/work/mine', 'claude', controller.signal)).rejects.toThrow('stop')
    expect(visible.mock.calls.length).toBeLessThan(ROWS / 2)
  })
})
