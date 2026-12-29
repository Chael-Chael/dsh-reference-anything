/** Stored settings of older versions (fixtures written by their own code) read by this one, and the way back. */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ReferenceRuntime from '../src/index.ts'
import type { ReferenceAnythingRemote } from '../src/host.ts'
import { applySettingsChanges, settingsChanges } from '../src/settings-diff.ts'
import * as localAgent from '../src/sources/local-agent/index.ts'
import { localAgentSettingsSchema } from '../src/sources/local-agent/settings.ts'
import WebChatSource from '../src/sources/web-chat/index.ts'
import { ALL_PROVIDERS, DEFAULT_ENABLED_AGENTS, pickerSourceSchema, type SettingsRecord } from '../src/wire.ts'
import { contextWithStorage, type StorageMedium } from './real-storage.ts'

const load = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/settings/${name}.json`, import.meta.url), 'utf8')) as StorageMedium
const running: Array<() => Promise<void>> = []
afterEach(async () => { for (const stop of running.splice(0)) await stop(); vi.unstubAllGlobals() })

async function start(medium: StorageMedium) {
  vi.stubGlobal('fetch', async () => { throw new Error('offline') })
  const ctx = contextWithStorage(medium)
  ctx.provide('typert', { register: () => () => undefined } as never)
  const fibers = [await ctx.plugin(ReferenceRuntime, {}), await ctx.plugin(WebChatSource, {}),
    await ctx.plugin(localAgent, { agents: [], extraRoots: [{ kind: 'claude-code', path: 'no-such-folder' }] } as never)]
  const stop = async () => { for (const fiber of fibers.splice(0).reverse()) await fiber.dispose() }
  running.push(stop)
  await vi.waitFor(() => { expect(ctx.get('referenceAnything')).toBeDefined(); expect(ctx.get('referenceChatHistory')).toBeDefined() })
  // Settings load through a queue the stores fill while starting.
  await new Promise(resolve => setTimeout(resolve, 20))
  const remote = ctx.get('referenceAnything') as ReferenceAnythingRemote
  return { remote, stop, async save(change: (settings: SettingsRecord) => void) { const next = structuredClone(remote.settingsGet()); change(next); return remote.settingsUpdate(next) } }
}
const menuOrder = (settings: SettingsRecord) => [...pickerSourceSchema.options].sort((a, b) => settings.picker![a].order - settings.picker![b].order)
const NEW_ORDER = ['files', 'agents', 'sessions', 'conversations', 'drives', 'plugins', 'commands', 'skills']
const OWN_ORDER = ['skills', 'files', 'commands', 'sessions', 'agents', 'conversations', 'drives', 'plugins']

describe('upgrading', () => {
  it.each(['0.5.2', '1bece38'])('from %s without any saved choice: new order, same platforms and Agents, not a new user', async version => {
    const medium = load(`${version}-untouched`)
    const stored = structuredClone(medium.reference_anything!.global) as SettingsRecord
    const { remote } = await start(medium)
    const settings = remote.settingsGet()
    expect(menuOrder(settings)).toEqual(NEW_ORDER)
    expect(settings.enabledProviders).toEqual(stored.enabledProviders)
    expect(settings.enabledAgents).toEqual(stored.enabledAgents)
    expect(remote.onboardingGet()).toEqual({ fresh: false, guide: 'none' })
  })

  it.each(['0.5.2', '1bece38'])('from %s with one switch changed: that switch and nothing else is a choice', async version => {
    const { remote } = await start(load(`${version}-one-switch`))
    const settings = remote.settingsGet()
    expect(settings.picker!.sessions.enabled).toBe(false)
    expect(menuOrder(settings)).toEqual(NEW_ORDER)
    expect(settings.enabledProviders).toEqual(['claude', 'kimi'])
    expect(settings.enabledAgents).not.toContain('codex')
    // 0.5.2 did not know three of today's Agents, so its list never switches them on.
    expect(settings.enabledAgents).toHaveLength(version === '0.5.2' ? 32 : 35)
  })

  it.each(['0.5.2', '1bece38'])('from %s with an own order, row count and shortcut: all kept, also after the next save', async version => {
    const app = await start(load(`${version}-own-order`))
    const check = (settings: SettingsRecord) => {
      expect(menuOrder(settings)).toEqual(OWN_ORDER)
      expect(settings.picker!.files.limit).toBe(9)
      expect(settings.picker!.drives.aliases).toEqual(['disk'])
      expect(settings).toMatchObject({ detailConcurrency: 3, autoSync: true })
    }
    check(app.remote.settingsGet())
    check(await app.save(settings => { settings.picker!.iconStyle = 'vivid' }))
  })
})

describe('storing only what changed', () => {
  it('keeps one saved choice beside the complete record an older version reads', async () => {
    const medium: StorageMedium = {}
    const app = await start(medium)
    await app.save(settings => { settings.picker!.iconStyle = 'vivid'; settings.enabledProviders = ['kimi'] })
    const rows = medium.reference_anything_sources!.tables.settings as Record<string, { value: unknown; changed: unknown }>
    expect(rows.menu!.changed).toEqual([{ path: ['iconStyle'], value: 'vivid' }])
    expect(rows.menu!.value).toEqual(app.remote.settingsGet().picker)
    // Nothing about Agents changed, so nothing says the user chose them.
    expect(rows['local-agent']).toMatchObject({ origin: 'legacy' })
    // The fields older versions require, and those whose old default differs.
    const global = medium.reference_anything!.global as Record<string, unknown>
    expect(global).toMatchObject({ opencliPath: 'opencli', profile: '', detailConcurrency: 8, historyMode: 'metadata-only', syncHistoryDays: null, enabledProviders: ['kimi'] })
    for (const key of ['autoSync', 'autoSyncMinutes', 'includeThinking', 'enabledAgents']) expect(global).not.toHaveProperty(key)
    await app.stop()
    expect((await start(medium)).remote.settingsGet()).toMatchObject({ enabledProviders: ['kimi'], autoSyncMinutes: 60, picker: { iconStyle: 'vivid' } })
  })

  it('writes no Agent into the shared record that 0.5.2 would reject', async () => {
    const medium: StorageMedium = {}
    const app = await start(medium)
    await app.save(settings => { settings.enabledAgents = ['cursor', 'codebuddy', 'opencowork'] })
    expect((medium.reference_anything!.global as SettingsRecord).enabledAgents).toEqual(['cursor'])
    expect(app.remote.settingsGet().enabledAgents).toEqual(['cursor', 'codebuddy', 'opencowork'])
  })

  it('stores the former default order when the user chooses it now', async () => {
    const medium: StorageMedium = {}
    const app = await start(medium)
    const orders = { commands: 0, skills: 5, files: 10, sessions: 20, agents: 25, conversations: 30, drives: 35, plugins: 40 }
    await app.save(settings => { for (const [key, order] of Object.entries(orders)) settings.picker![key as 'files'].order = order })
    await app.stop()
    expect(menuOrder((await start(medium)).remote.settingsGet())[0]).toBe('commands')
  })

  it('forgets a choice set back to the default', async () => {
    const medium: StorageMedium = {}
    const app = await start(medium)
    await app.save(settings => { settings.picker!.files.limit = 9 })
    await app.save(settings => { settings.picker!.files.limit = 6 })
    expect((medium.reference_anything_sources!.tables.settings!.menu as { changed: unknown }).changed).toEqual([])
  })

  it('keeps switched-off Agents off when a newer version stored one this version does not know', () => {
    expect(localAgentSettingsSchema.parse({ enabledAgents: ['codex', 'agent-of-the-future'] }).enabledAgents).toEqual(['codex'])
    expect(localAgentSettingsSchema.parse({}).enabledAgents).toEqual([...DEFAULT_ENABLED_AGENTS])
  })

  it('remembers removals and treats lists as one value', () => {
    const defaults = { map: { a: 1, b: 2 }, list: [1, 2], size: 3 }
    const value = { map: { b: 2, c: 4 }, list: [2], size: 3 }
    const changes = settingsChanges(value, [defaults])
    expect(changes).toEqual([{ path: ['map', 'c'], value: 4 }, { path: ['map', 'a'] }, { path: ['list'], value: [2] }])
    expect(applySettingsChanges(defaults, changes)).toEqual(value)
    expect(applySettingsChanges({ ...defaults, size: 9 }, changes)).toEqual({ ...value, size: 9 })
    expect(defaults).toEqual({ map: { a: 1, b: 2 }, list: [1, 2], size: 3 })
  })

  it('stores an own key named __proto__ as plain data', () => {
    const value = JSON.parse('{"map":{"__proto__":{"polluted":true}}}') as unknown
    const restored = applySettingsChanges({ map: {} }, settingsChanges(value, [{ map: {} }]))
    expect(JSON.stringify(restored)).toBe(JSON.stringify(value))
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })
})

it('has every platform on in the untouched fixture, as those versions did', () => {
  expect((load('1bece38-untouched').reference_anything!.global as SettingsRecord).enabledProviders).toEqual([...ALL_PROVIDERS])
})
