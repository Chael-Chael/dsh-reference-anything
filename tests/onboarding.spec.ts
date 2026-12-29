import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import ReferenceRuntime from '../src/index.ts'
import { ReferenceAnythingRemote } from '../src/host.ts'
import { isFreshInstall, onboardingSchema } from '../src/onboarding.ts'
import { memorySettings, SourceSettingsRegistry } from '../src/settings.ts'
import { defaultLocalAgentSettings } from '../src/sources/local-agent/settings.ts'
import WebChatSource from '../src/sources/web-chat/index.ts'
import { referenceAnythingDomainSpec } from '../src/store/spec.ts'
import { ALL_PROVIDERS, DEFAULT_ENABLED_AGENTS, defaultPickerSettings, defaultSettingsRecord, pickerRows, pickerSourceSchema } from '../src/wire.ts'

/** The table half of a storage domain. */
function memoryDomain() {
  const tables = new Map<string, Map<string, unknown>>()
  return { table(name: string) { let rows = tables.get(name); if (!rows) tables.set(name, rows = new Map()); const table = rows
    return { get: (key: string) => table.get(key), entries: () => table.entries(), put: async (key: string, value: unknown) => { table.set(key, value) } } },
  async close() {} } as never
}

describe('defaults of a new installation', () => {
  it('lists files, then Agents, and commands and skills after every other group', () => {
    const picker = defaultPickerSettings()
    const order = [...pickerSourceSchema.options].sort((a, b) => picker[a].order - picker[b].order)
    expect(order).toEqual(['files', 'agents', 'sessions', 'conversations', 'drives', 'plugins', 'commands', 'skills'])
    // Groups of other plugins start at 50.
    expect(Math.min(picker.commands.order, picker.skills.order)).toBeGreaterThan(60)
  })

  it('shows 3 rows for an empty search and 6 for a search, unless the user chose a number', () => {
    const { limit } = defaultPickerSettings().files
    expect([pickerRows(limit, false), pickerRows(limit, true)]).toEqual([3, 6])
    expect([pickerRows(9, false), pickerRows(9, true)]).toEqual([9, 9])
    expect(pickerRows(limit, false, true)).toBe(6)
  })

  it('starts with every web platform off', () => {
    expect(referenceAnythingDomainSpec.global.initial.enabledProviders).toEqual([])
  })

  it('names the Agents that start on, so one added later starts off', () => {
    // Do not extend this list: a new Agent must stay off until the user switches it on.
    expect(DEFAULT_ENABLED_AGENTS).toHaveLength(36)
    expect(defaultLocalAgentSettings().enabledAgents).toEqual([...DEFAULT_ENABLED_AGENTS])
  })
})

describe('fresh-install signal', () => {
  const fresh = defaultSettingsRecord() as unknown as Record<string, unknown>
  it('is true only when nothing was saved and no chat was synced', () => {
    expect(isFreshInstall({ untouched: true, legacy: fresh }, true)).toBe(true)
    expect(isFreshInstall({ untouched: true, legacy: undefined }, true)).toBe(true)
    expect(isFreshInstall({ untouched: false, legacy: fresh }, true)).toBe(false)
    expect(isFreshInstall({ untouched: true, legacy: fresh }, false)).toBe(false)
  })
  it('takes a detected browser profile or OpenCLI path for no choice', () => {
    expect(isFreshInstall({ untouched: true, legacy: { ...fresh, profile: 'work', opencliPath: '/bin/opencli' } }, undefined)).toBe(true)
  })
  it('never takes an existing user for a new one', () => {
    // Older versions wrote their defaults, every platform on, at the first start.
    expect(isFreshInstall({ untouched: true, legacy: { ...fresh, enabledProviders: [...ALL_PROVIDERS] } }, undefined)).toBe(false)
    // Storage or the Web-chat source is still loading.
    expect(isFreshInstall({ untouched: undefined, legacy: undefined }, true)).toBeUndefined()
    expect(isFreshInstall({ untouched: true, legacy: undefined }, undefined)).toBeUndefined()
    expect(isFreshInstall(undefined, undefined)).toBeUndefined()
  })
  it('counts a user save but not the guide state', async () => {
    const registry = new SourceSettingsRegistry()
    expect(registry.untouched()).toBeUndefined()
    await registry.attach(memoryDomain())
    const guide = registry.define('onboarding', { schema: onboardingSchema, defaults: { guide: 'none' as const } })
    await guide.handle.update({ guide: 'started' })
    expect(registry.untouched()).toBe(true)
    const other = registry.define('other', { schema: onboardingSchema, defaults: { guide: 'none' as const } })
    await other.handle.update({ guide: 'started' })
    expect(registry.untouched()).toBe(false)
  })
  it('asks the Web-chat source about synced chats and changed settings', () => {
    const ask = (conversations: unknown[], syncStates: unknown[], settings: unknown) => (WebChatSource.prototype as unknown as { untouched(this: unknown): boolean })
      .untouched.call({ store: { conversations: { entries: () => conversations }, syncStates: { entries: () => syncStates }, settings } })
    expect(ask([], [], defaultSettingsRecord())).toBe(true)
    expect(ask([['a', {}]], [], defaultSettingsRecord())).toBe(false)
    expect(ask([], [['a', {}]], defaultSettingsRecord())).toBe(false)
    expect(ask([], [], { ...defaultSettingsRecord(), enabledProviders: ['kimi'] })).toBe(false)
  })
})

describe('guide state', () => {
  it('is remembered and reported beside the signal', async () => {
    const ctx = new Context()
    await ctx.plugin(ReferenceRuntime, {})
    const remote = new ReferenceAnythingRemote(ctx)
    expect(remote.onboardingGet()).toEqual({ guide: 'none' })
    expect(await remote.onboardingSet({ guide: 'skipped' })).toMatchObject({ guide: 'skipped' })
    // A second tab can finish sending its start request after this tab skipped the guide.
    await remote.onboardingSet({ guide: 'started' })
    expect(remote.onboardingGet().guide).toBe('skipped')
    expect(memorySettings(onboardingSchema, { guide: 'none' }).get()).toEqual({ guide: 'none' })
  })
})
