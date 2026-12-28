import { Context } from '@deepseek-ai/cordis'
import { Loader } from '@deepseek-ai/cordis-plugin-loader'
import { Include, applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { LocalPluginRemote } from '../src/sources/local-plugin-remote.ts'

describe('local plugin discovery', () => {
  let root: string
  let ctx: Context
  let remote: LocalPluginRemote
  const signal = () => new AbortController().signal

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'reference-plugins-'))
    ctx = new Context()
    await ctx.plugin(Loader, { baseUrl: pathToFileURL(root).href + '/' })
    // Imports use small plugins, but composition, effective disables and lifecycle are real Cordis.
    vi.spyOn(ctx.loader, 'import').mockImplementation(async name => name === 'cordis:include' ? Include : ({
      name, inject: name === 'waiting-plugin' ? ['missingService'] : [], apply: () => {},
    }))
    ctx.provide('references', { settingsOf: () => ({ onlyLive: false, showDeepSeek: true }) } as never)
    remote = new LocalPluginRemote(ctx, () => ({ onlyLive: false, showDeepSeek: true }))
  })
  afterEach(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  async function install(name: string, metadata: Record<string, unknown> = {}, directory = join(root, 'node_modules', name)) {
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version: '1.2.3', ...metadata }))
    return directory
  }

  it('uses composed entries and lifecycle, excludes libraries and includes declared bundles', async () => {
    await writeFile(join(root, 'package.json'), JSON.stringify({
      dependencies: { library: '^1', 'installed-plugin': '^1', 'enabled-plugin': '^1' },
      dsh: { profile: { bundles: ['bundle-only'] } },
    }))
    await install('library')
    await install('installed-plugin', { dsh: { bundle: { patch: './cordis.patch.yml' } } })
    await install('bundle-only', { dsh: { bundle: { patch: './cordis.patch.yml' } } })
    await install('enabled-plugin')
    await install('disabled-plugin')
    const entries = applyEntryPatches([], [
      { insert: [{ id: 'first', name: 'enabled-plugin' }] },
      { insert: [{ id: 'second', name: 'disabled-plugin' }, { id: 'waiting', name: 'waiting-plugin' }] },
      { id: 'first', config: { value: 1 } },
      { id: 'second', disabled: true },
      { insert: [{ id: 'duplicate', name: 'enabled-plugin', disabled: true }] },
    ], () => {})
    await ctx.loader.root.update(entries)
    await ctx.loader.await()
    const rows = await remote.localPlugins(signal())
    expect(rows.map(row => [row.name, row.status])).toEqual([
      ['enabled-plugin', 'live'], ['bundle-only', 'inert'], ['installed-plugin', 'inert'],
      ['waiting-plugin', 'inert'], ['disabled-plugin', 'disabled'],
    ])
    expect(rows[0]).toMatchObject({ version: '1.2.3', directory: await realpath(join(root, 'node_modules', 'enabled-plugin')) })
    await ctx.loader.root.update(applyEntryPatches(entries, [{ id: 'second', disabled: false }], () => {}))
    await ctx.loader.await()
    expect((await remote.localPlugins(signal())).find(row => row.name === 'disabled-plugin')?.status).toBe('live')
  })

  it('lists more plugins than one lookup batch, in order, and sees a changed manifest next time', async () => {
    const names = Array.from({ length: 70 }, (_, index) => `many-${String(index).padStart(2, '0')}`)
    await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: Object.fromEntries([...names, 'not-installed'].map(name => [name, '^1'])) }))
    await Promise.all(names.map(name => install(name, { dsh: { client: {} } })))
    await ctx.loader.root.update(names.slice(0, 40).map((name, index) => ({ id: `e${index}`, name })))
    await ctx.loader.await()
    const rows = await remote.localPlugins(signal())
    expect(rows.map(row => row.name)).toEqual(names)
    expect(rows.map(row => row.status)).toEqual(names.map((_, index) => index < 40 ? 'live' : 'inert'))
    expect(rows.every(row => row.version === '1.2.3' && row.directory)).toBe(true)
    await install('many-69', { version: '2.0.0', dsh: { client: {} } })
    expect((await remote.localPlugins(signal())).at(-1)).toMatchObject({ name: 'many-69', version: '2.0.0' })
  })

  it('resolves linked and relative plugin sources outside the profile node_modules', async () => {
    const directory = await install('local-plugin', {}, join(root, 'source with spaces'))
    await mkdir(join(root, 'node_modules'), { recursive: true })
    await symlink(directory, join(root, 'node_modules', 'local-plugin'), process.platform === 'win32' ? 'junction' : 'dir')
    await writeFile(join(directory, 'index.js'), '')
    await ctx.loader.root.update([
      { id: 'linked', name: 'local-plugin' },
      { id: 'relative', name: './source with spaces/index.js', disabled: true },
    ])
    await ctx.loader.await()
    expect(await remote.localPlugins(signal())).toEqual([
      { id: 'linked', name: 'local-plugin', label: 'local-plugin', status: 'live', version: '1.2.3', directory: await realpath(directory) },
    ])
  })

  it('reads nested include entries after multiple patch layers and effective disables', async () => {
    const file = join(root, 'cordis.json')
    const directory = await install('enabled-plugin')
    const entrypoint = join(directory, 'index.mjs')
    await writeFile(entrypoint, 'export function apply() {}')
    await writeFile(file, JSON.stringify([{ id: 'enabled', name: pathToFileURL(entrypoint).href }]))
    await ctx.loader.root.update([{ id: 'include', name: 'cordis:include', config: {
      path: pathToFileURL(file).href,
      patches: [
        { insert: [{ id: 'disabled', name: 'disabled-plugin' }] },
        { id: 'enabled', config: { value: 1 } },
        { id: 'disabled', disabled: true },
      ],
    } }])
    await ctx.loader.await()
    expect((await remote.localPlugins(signal())).map(row => [row.name, row.status])).toEqual([
      ['enabled-plugin', 'live'], ['disabled-plugin', 'disabled'],
    ])
  })

  it('returns no guessed profile without a loader and rejects cancelled requests', async () => {
    const isolated = new Context()
    try { expect(await new LocalPluginRemote(isolated, () => ({ onlyLive: false, showDeepSeek: true })).localPlugins(signal())).toEqual([]) }
    finally { await isolated.fiber.dispose() }
    await expect(remote.localPlugins(AbortSignal.abort())).rejects.toThrow()
  })
})
