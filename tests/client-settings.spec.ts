import { AGENT_ICON_SVG, AGENT_ICON_MONO_URI } from '../src/client/agent-icons.ts'
import { describe, expect, it } from 'vitest'
import { REFERENCE_ANYTHING_LOGO } from '../src/client/logo.ts'
import { defaultPickerSettings, pickerSettingsSchema, samePickerSettings, settingsRecordSchema } from '../src/wire.ts'
import { OPENCLI_EXTENSION_STORE_URL, runSetupSequence, setupReady } from '../src/client/health.ts'
import type { Health } from '../src/client/remote.ts'
import { AGENT_KINDS } from '../src/sources/local-agent/registry.ts'
import { ALL_LOCAL_AGENTS, DEFAULT_ENABLED_AGENTS, READABLE_LOCAL_AGENTS } from '../src/wire.ts'

const healthy: Health = {
  version: '1.8.6', daemon: 'Daemon: running (PID 1)', pluginInstalled: true, updateAvailable: false,
  daemonRunning: true, extensionConnected: true, extensionState: 'connected',
  opencliCompatible: true, daemonStale: false, connectivityOk: true, connectivityChecked: true, adapterCommandsReady: true, adapterCompatible: true,
}

describe('settings source registration guard', () => {
  it('fills missing agent action flags in existing settings and detects their changes', () => {
    const picker = defaultPickerSettings()
    const { showImport, showSummary, skipConfirmation, ...legacy } = picker.agents
    expect([showImport, showSummary, skipConfirmation]).toEqual([true, false, false])
    expect(pickerSettingsSchema.parse({ ...picker, agents: legacy })).toEqual(picker)
    for (const key of ['showImport', 'showSummary', 'skipConfirmation'] as const) {
      expect(samePickerSettings(picker, { ...picker, agents: { ...picker.agents, [key]: !picker.agents[key] } })).toBe(false)
    }
  })
  it('keeps the durable local-agent enum identical to the runtime registry', () => {
    expect(READABLE_LOCAL_AGENTS).toEqual(AGENT_KINDS)
    expect(ALL_LOCAL_AGENTS).toHaveLength(38)
    for (const agent of ALL_LOCAL_AGENTS) {
      expect(AGENT_ICON_SVG[agent]).toContain('<svg')
      const mono = decodeURIComponent(AGENT_ICON_MONO_URI[agent]!)
      expect(mono).toContain('<svg')
      expect(mono.replace(/<clipPath\b[\s\S]*?<\/clipPath>/g, '')).not.toMatch(/<rect (?:x="-4" y="-4" )?width="(32|512|280|30)" height="\1"/)
      expect(mono).not.toContain('<g filter="url(#filter')
    }
  })
  it('defaults every @ source to six visible items', () => {
    const picker = defaultPickerSettings()
    // Keyed rather than positional so adding a group does not require editing a
    // literal, and so a failure names the group that broke the rule.
    const groups = Object.entries(picker)
      .flatMap(([key, source]) => typeof source === 'object' && key !== 'groups' ? [[key, source as { limit: number; maxCandidates: number }] as const] : [])
    expect(groups.map(([key, source]) => [key, source.limit]))
      .toEqual(groups.map(([key]) => [key, 6]))
    expect(picker.displayMode).toBe('collapse')
    expect(groups.map(([key, source]) => [key, source.maxCandidates]))
      .toEqual(groups.map(([key]) => [key, 50]))
  })

  it('migrates an older settings record to the new safe defaults', () => {
    const value = settingsRecordSchema.parse({
      opencliPath: 'opencli', profile: '', detailConcurrency: 2, autoSync: false,
      autoSyncMinutes: 60, historyMode: 'metadata-only', referenceUiMode: 'official',
    })
    expect(value).toMatchObject({ syncOnStartup: false, syncHistoryDays: null, includeThinking: false, inputRenderMode: 'pill', cloudDriveDownloadDirectory: '' })
    expect(value).not.toHaveProperty('referenceUiMode')
    expect(value.enabledProviders).toEqual(['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi'])
    // Agents added in a later version stay off until the user turns them on.
    expect(value.enabledAgents).toEqual(DEFAULT_ENABLED_AGENTS)
    expect(settingsRecordSchema.parse({ ...value, enabledAgents: ['codex'], agentDirectories: { trae: 'D:/extra' } })).toMatchObject({ enabledAgents: ['codex'], agentDirectories: { trae: 'D:/extra' } })
  })

  it('bounds the persisted download directory length', () => {
    const base = {
      opencliPath: 'opencli', profile: '', detailConcurrency: 2, autoSync: false,
      autoSyncMinutes: 60, historyMode: 'metadata-only',
    }
    expect(settingsRecordSchema.safeParse({ ...base, cloudDriveDownloadDirectory: 'x'.repeat(4096) }).success).toBe(true)
    expect(settingsRecordSchema.safeParse({ ...base, cloudDriveDownloadDirectory: 'x'.repeat(4097) }).success).toBe(false)
  })
  // `settingsRecordSchema` is the durable read boundary for the domain global,
  // so a missing key does not degrade one group — it rejects the whole medium
  // and takes every other setting with it. Any @ group added from now on needs
  // the same `.default()` and belongs in this list.
  it.each([
    ['agents', { showImport: true, showSummary: false, skipConfirmation: false, enabled: true, order: 25, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['agent', 'cc', 'claude-code', 'codex', 'cursor', 'gemini-cli', 'qoder', 'reasonix', 'openclaw', 'hermes', 'pi', 'omp', 'grokbuild', 'grok-build', 'kimi-cli', 'kimi-code', 'opencode', 'mimocode', 'mimo', 'zcode'] }],
    ['drives', { enabled: true, order: 35, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['drive'] }],
    ['plugins', { enabled: true, order: 40, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['plugin'], onlyLive: false, showDeepSeek: true }],
  ] as const)('fills in the %s picker key when it arrived after the record was written', (key, expected) => {
    const saved = defaultPickerSettings() as Record<string, unknown>
    delete saved[key]
    const value = settingsRecordSchema.parse({
      opencliPath: 'opencli', profile: '', detailConcurrency: 2, autoSync: false,
      autoSyncMinutes: 60, historyMode: 'metadata-only', picker: saved,
    })
    expect(value.picker?.[key]).toEqual(expected)
    expect(value.picker?.conversations).toEqual(defaultPickerSettings().conversations)
  })

  it('rejects nothing when both late keys are missing at once, which is what an rc.7 record looks like', () => {
    const saved = defaultPickerSettings() as Record<string, unknown>
    delete saved['agents']
    delete saved['drives']
    delete saved['plugins']
    const value = settingsRecordSchema.parse({
      opencliPath: 'opencli', profile: '', detailConcurrency: 2, autoSync: false,
      autoSyncMinutes: 60, historyMode: 'metadata-only', picker: saved,
    })
    // The missing group gets the place it had among the orders saved with that record.
    expect(value.picker).toEqual({ ...defaultPickerSettings(), agents: { ...defaultPickerSettings().agents, order: 25 } })
  })

  it('treats an unchanged picker returned by an unrelated settings save as equal', () => {
    const original = defaultPickerSettings()
    const roundTripped = structuredClone(original)

    expect(samePickerSettings(original, roundTripped)).toBe(true)
  })

  it('detects picker behavior changes', () => {
    const original = defaultPickerSettings()
    const changed = structuredClone(original)
    changed.conversations.enabled = false

    expect(samePickerSettings(original, changed)).toBe(false)
    expect(samePickerSettings(original, { ...original, displayMode: 'native-scroll' })).toBe(false)
  })

  it('preserves the disabled plugin switch on reload and detects it for source registration', () => {
    const picker = defaultPickerSettings()
    picker.plugins.enabled = false
    const record = settingsRecordSchema.parse({
      opencliPath: 'opencli', profile: '', detailConcurrency: 2, autoSync: false,
      autoSyncMinutes: 60, historyMode: 'metadata-only', picker,
    })
    expect(record.picker?.plugins.enabled).toBe(false)
    expect(samePickerSettings(defaultPickerSettings(), record.picker!)).toBe(false)
  })
})

describe('browser extension install', () => {
  it('points the store URL at the OpenCLI Browser Bridge extension', () => {
    expect(OPENCLI_EXTENSION_STORE_URL).toBe('https://chromewebstore.google.com/detail/opencli/ildkmabpimmkaediidaifkhjpohdnifk')
  })

  it('is ready only when every bridge prerequisite is satisfied', () => {
    expect(setupReady(healthy)).toBe(true)
    expect(setupReady(undefined)).toBe(false)
    expect(setupReady({ ...healthy, version: '' })).toBe(false)
    expect(setupReady({ ...healthy, daemonRunning: false })).toBe(false)
    expect(setupReady({ ...healthy, daemonStale: true })).toBe(false)
    expect(setupReady({ ...healthy, extensionConnected: false })).toBe(false)
    expect(setupReady({ ...healthy, connectivityOk: false })).toBe(false)
    expect(setupReady({ ...healthy, pluginInstalled: false })).toBe(false)
    expect(setupReady({ ...healthy, adapterCompatible: false })).toBe(false)
  })

  it('runs recovery steps in dependency order and rechecks between them', async () => {
    const order: string[] = []
    let current: Health = {
      ...healthy, version: '', opencliCompatible: false, pluginInstalled: false, adapterCompatible: false,
      daemonRunning: false, daemonStale: false, extensionConnected: false, extensionState: 'daemon-offline', connectivityOk: false,
    }
    await runSetupSequence({
      health: () => current,
      refresh: async () => { order.push('refresh') },
      discoverOpenCli: async () => { order.push('discover'); return { found: true, executable: 'found-opencli', version: '1.8.6' } },
      selectOpenCli: async () => { order.push('select'); current = { ...current, version: '1.8.6', opencliCompatible: true } },
      installOpenCli: async () => { order.push('install-opencli') },
      installAdapter: async () => { order.push('adapter'); current = { ...current, pluginInstalled: true, updateAvailable: false, adapterCompatible: true } },
      restartDaemon: async () => { order.push('daemon'); current = { ...current, daemonRunning: true, extensionState: 'disconnected' } },
      stage: value => { order.push(`stage:${value}`) },
    })
    expect(order).toEqual([
      'stage:checking', 'stage:opencli', 'discover', 'select', 'refresh',
      'stage:adapter', 'adapter', 'refresh', 'stage:daemon', 'daemon', 'stage:checking', 'refresh',
    ])
  })

  it('does not rewrite healthy dependencies during setup', async () => {
    const called: string[] = []
    await runSetupSequence({
      health: () => healthy,
      refresh: async () => { called.push('refresh') },
      discoverOpenCli: async () => { called.push('discover'); return { found: false, executable: '', version: '' } },
      selectOpenCli: async () => { called.push('select') }, installOpenCli: async () => { called.push('opencli') },
      installAdapter: async () => { called.push('adapter') }, restartDaemon: async () => { called.push('daemon') },
      stage: value => { called.push(`stage:${value}`) },
    })
    expect(called).toEqual(['stage:checking', 'stage:checking', 'refresh'])
  })

  it('repairs an installed adapter when its modules failed to load', async () => {
    const called: string[] = []
    let current: Health = { ...healthy, adapterCommandsReady: false, adapterCompatible: false, pluginError: 'import failed' }
    await runSetupSequence({
      health: () => current,
      refresh: async () => { called.push('refresh') },
      discoverOpenCli: async () => ({ found: true, executable: 'opencli', version: '1.8.6' }),
      selectOpenCli: async () => {}, installOpenCli: async () => {},
      installAdapter: async () => { called.push('repair'); current = { ...healthy } },
      restartDaemon: async () => {}, stage: value => { called.push(`stage:${value}`) },
    })

    expect(called).toEqual(['stage:checking', 'stage:adapter', 'repair', 'refresh', 'stage:checking', 'refresh'])
  })
})

describe('settings header logo', () => {
  it('inlines an icon sized for its 36px slot, not the README artwork', () => {
    const png = Buffer.from(REFERENCE_ANYTHING_LOGO.replace('data:image/png;base64,', ''), 'base64')
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128])
    expect(REFERENCE_ANYTHING_LOGO.length).toBeLessThan(32_000)
  })
})
