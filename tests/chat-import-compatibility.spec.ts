import { Context } from '@deepseek-ai/cordis'
import { Loader } from '@deepseek-ai/cordis-plugin-loader'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chatImportCompatibility, missingChatImportApis, upgradeChatImport } from '../src/chat-import-compatibility.ts'
const installBundle = vi.fn()
import { resolveLocalPlugins } from '../src/local-plugins.ts'
import { LocalAgentRemote } from '../src/sources/local-agent/remote.ts'
import { removeTemp } from './helpers/temp.ts'

vi.mock('../src/local-plugins.ts', () => ({ resolveLocalPlugins: vi.fn() }))

let ctx: Context
let directory: string
beforeEach(async () => {
  vi.resetAllMocks()
  directory = await mkdtemp(join(tmpdir(), 'chat-import-compatibility-'))
  ctx = new Context()
  ctx.provide('pluginManager', { installBundle } as never)
  installBundle.mockResolvedValue({ application: 'restart-required' })
  await ctx.plugin(Loader, { baseUrl: pathToFileURL(directory).href + '/' })
  await writeFile(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'dsh-chat-import': '0.25.2' }, dsh: { profile: { bundles: ['dsh-chat-import'] } } }))
  vi.mocked(resolveLocalPlugins).mockResolvedValue([{ id: 'import', name: 'dsh-chat-import', label: 'Chat Import', version: '0.25.2', status: 'live' }])
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ name: 'dsh-chat-import', version: '0.27.3' })))
})
afterEach(async () => { await ctx.fiber.dispose(); await removeTemp(directory); vi.unstubAllGlobals() })

it('checks actual capabilities, including incomplete or absent services', () => {
  expect(missingChatImportApis(undefined)).toEqual(['scanDiscover', 'importPath', 'resumeSummary'])
  expect(missingChatImportApis({ scanDiscover() {}, importPath() {}, resumeSummary: true })).toEqual(['resumeSummary'])
  expect(missingChatImportApis({ scanDiscover() {}, importPath() {}, resumeSummary() {} })).toEqual([])
})
it('reports an old independently loaded plugin and upgrades only its owning profile', async () => {
  expect(await chatImportCompatibility(ctx)).toMatchObject({ state: 'incompatible', version: '0.25.2', canUpgrade: true })
  await upgradeChatImport(ctx)
  expect(installBundle).toHaveBeenCalledWith('dsh-chat-import@0.27.3', { enabled: true })
})
it('works where cordis keeps the root context only under a symbol (DSH 0.3 and newer)', async () => {
  const newer = new Proxy(ctx, { get(target, prop, receiver) {
    if (prop === 'root') throw new Error('cannot get property "root" without inject')
    return prop === Symbol.for('cordis.root') ? target : Reflect.get(target, prop, receiver)
  } })
  expect(await chatImportCompatibility(newer)).toMatchObject({ state: 'incompatible', canUpgrade: true })
  await upgradeChatImport(newer)
  expect(await chatImportCompatibility(newer)).toMatchObject({ state: 'restart-required' })
})
it('never enables a user-disabled bundle or upgrades a bundled-only provider', async () => {
  await writeFile(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'dsh-chat-import': '0.25.2' }, dsh: { profile: { bundles: [] } } }))
  expect(await chatImportCompatibility(ctx)).toMatchObject({ state: 'disabled', canUpgrade: false })
  await upgradeChatImport(ctx)
  await writeFile(join(directory, 'package.json'), '{}')
  expect(await chatImportCompatibility(ctx)).toMatchObject({ canUpgrade: true })
  expect(installBundle).not.toHaveBeenCalled()
})
it.each(['0.25.2', '0.26.0', '0.26.2'])('rejects registry versions below the minimum: %s', async version => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ name: 'dsh-chat-import', version }))
  await expect(upgradeChatImport(ctx)).rejects.toThrow('0.27.3')
  expect(installBundle).not.toHaveBeenCalled()
})
it('does not downgrade a newer plugin with missing APIs or install an invalid response', async () => {
  vi.mocked(resolveLocalPlugins).mockResolvedValue([{ id: 'import', name: 'dsh-chat-import', label: 'Chat Import', version: '0.28.0', status: 'live' }])
  await expect(upgradeChatImport(ctx)).rejects.toThrow('No newer')
  vi.mocked(fetch).mockResolvedValue(Response.json({ name: 'other-package', version: '0.99.0' }))
  await expect(upgradeChatImport(ctx)).rejects.toThrow('Invalid')
  expect(installBundle).not.toHaveBeenCalled()
})
it('deduplicates upgrade clicks and reports restart only after a successful install', async () => {
  const remote = new LocalAgentRemote(ctx)
  await Promise.all([remote.chatImportUpgradeInstall(new AbortController().signal), remote.chatImportUpgradeInstall(new AbortController().signal)])
  expect(installBundle).toHaveBeenCalledTimes(1)
  expect(await remote.chatImportStatus()).toMatchObject({ state: 'restart-required', canUpgrade: false })
})
it('keeps upgrade retryable after installation failure', async () => {
  vi.mocked(installBundle).mockRejectedValueOnce(new Error('network failed'))
  const remote = new LocalAgentRemote(ctx)
  await expect(remote.chatImportUpgradeInstall(new AbortController().signal)).rejects.toThrow('network failed')
  expect(await remote.chatImportStatus()).toMatchObject({ state: 'incompatible', canUpgrade: true })
  await remote.chatImportUpgradeInstall(new AbortController().signal)
  expect(installBundle).toHaveBeenCalledTimes(2)
})

it('offers an explicit upgrade for an API-ready 0.26.1 provider so omp can be imported', async () => {
  vi.mocked(resolveLocalPlugins).mockResolvedValue([{ id: 'import', name: 'dsh-chat-import', label: 'Chat Import', version: '0.26.1', status: 'live' }])
  ctx.provide('chatImport', { scanDiscover() {}, importPath() {}, resumeSummary() {} } as never)
  expect(await chatImportCompatibility(ctx)).toMatchObject({ state: 'incompatible', canUpgrade: true, missing: [] })
  await upgradeChatImport(ctx)
  expect(installBundle).toHaveBeenCalledWith('dsh-chat-import@0.27.3', { enabled: true })
})
it('updates in place when DSH refuses to install over an existing version (0.3 and newer with HMR)', async () => {
  const updateBundle = vi.fn(async () => ({ result: { application: 'applied' } }))
  Object.assign(ctx.get('pluginManager') as object, { updateBundle })
  installBundle.mockResolvedValue({ application: 'failed', error: { code: 'already-installed' } })
  await upgradeChatImport(ctx)
  expect(updateBundle).toHaveBeenCalledWith('dsh-chat-import', '0.27.3')
  updateBundle.mockResolvedValue({ result: { application: 'failed', error: { code: 'incompatible-version' } } } as never)
  await expect(upgradeChatImport(ctx)).rejects.toThrow('incompatible-version')
})
