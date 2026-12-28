import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'
import type { LocalPluginCandidate } from './contract.ts'
import type { ReferenceSource } from './types.ts'
import { sliceTurns } from './window.ts'
import { ReferenceAnythingError } from './errors.ts'
import { defaultLocalPluginSettings, localPluginVisible, type LocalPluginSettings } from './local-plugin-settings.ts'

export function createPluginReferenceSource(ctx: Context, settings: () => LocalPluginSettings = defaultLocalPluginSettings): ReferenceSource {
  return {
    id: 'local-plugin', requiresGrant: true,
    available: async () => Boolean(ctx.get('loader')),
    async list(query, limit, signal) {
      signal?.throwIfAborted()
      const current = settings()
      return (await resolveLocalPlugins(ctx)).filter(row => localPluginVisible(row, current) && row.name.toLowerCase().includes(query.toLowerCase())).slice(0, limit)
        .map(row => ({ ref: { source: 'local-plugin', id: row.name }, label: row.name }))
    },
    async read(ref, window, signal) {
      signal?.throwIfAborted()
      const plugin = (await resolveLocalPlugins(ctx)).find(row => row.name === ref.id)
      if (plugin && !localPluginVisible(plugin, settings())) {
        throw new ReferenceAnythingError(`Plugin ${ref.id} is hidden by Reference Anything settings`, 'SOURCE_DISABLED')
      }
      if (!plugin?.directory) throw new Error(`Plugin directory unavailable: ${ref.id}`)
      return {
        ref, label: plugin.name, partial: false, capturedAt: Date.now(),
        body: sliceTurns([{ role: 'document', text: JSON.stringify({ name: plugin.name, version: plugin.version, directory: plugin.directory, note: 'Use file tools to inspect this plugin directory. Source contents have not been read.' }) }], window),
      }
    },
  }
}

const manifestSchema = z.object({
  name: z.string().optional(), version: z.string().optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  dsh: z.object({
    bundle: z.object({ patch: z.string() }).optional(),
    client: z.unknown().optional(),
    profile: z.object({ bundles: z.array(z.string()).optional() }).optional(),
  }).optional(),
})

async function readManifest(directory: string) {
  try { return manifestSchema.parse(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))) }
  catch { return undefined /* Missing or invalid optional metadata must not hide a configured entry. */ }
}

async function pluginPackage(name: string, baseUrl: string | undefined) {
  if (!baseUrl?.startsWith('file:')) return undefined
  const require = createRequire(new URL('./package.json', baseUrl))
  if (!name.startsWith('.') && !name.startsWith('/') && !name.includes(':')) {
    const packageName = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')
    for (const searchPath of require.resolve.paths(packageName) ?? []) {
      const directory = join(searchPath, packageName)
      const manifest = await readManifest(directory)
      if (manifest) return { directory: await realpath(directory), manifest }
    }
    return undefined
  }
  try {
    const url = isAbsolute(name) ? pathToFileURL(name) : new URL(name.replace(/\\/gu, '/'), baseUrl)
    const path = await realpath(fileURLToPath(url))
    const directory = (await stat(path)).isDirectory() ? path : dirname(path)
    let parent = directory
    while (true) {
      const manifest = await readManifest(parent)
      if (manifest) return manifest.dsh?.profile ? { directory, manifest: {} } : { directory: parent, manifest }
      if (dirname(parent) === parent) return { directory, manifest: {} }
      parent = dirname(parent)
    }
  } catch { return undefined /* A disabled or failed local entry may no longer exist on disk. */ }
}

type PluginPackage = Awaited<ReturnType<typeof pluginPackage>>
type PackageLookups = Map<string, Promise<PluginPackage>>

/** Packages looked up at once. Bounded: a lookup that ran out of file handles would read as "no manifest". */
const LOOKUP_BATCH = 32

/** Look packages up together, in order; `known` holds this call's earlier lookups, so none is repeated. */
async function pluginPackages(known: PackageLookups, wanted: ReadonlyArray<readonly [name: string, baseUrl: string | undefined]>): Promise<PluginPackage[]> {
  const found: PluginPackage[] = []
  for (let at = 0; at < wanted.length; at += LOOKUP_BATCH) {
    found.push(...await Promise.all(wanted.slice(at, at + LOOKUP_BATCH).map(([name, baseUrl]) => {
      const key = JSON.stringify([name, baseUrl])
      let lookup = known.get(key)
      if (!lookup) known.set(key, lookup = pluginPackage(name, baseUrl))
      return lookup
    })))
  }
  return found
}

const STATUS_ORDER = { live: 0, inert: 1, disabled: 2 } as const
// Cordis publishes FiberState as an ambient const enum, unavailable with verbatimModuleSyntax.
const ACTIVE = 2 // FiberState.ACTIVE

/** Read the active loader's composed entries, including bundle patches and effective disables. */
export async function resolveLocalPlugins(ctx: Context): Promise<readonly LocalPluginCandidate[]> {
  const loader = ctx.get('loader')
  if (!loader) return []
  const plugins = new Map<string, LocalPluginCandidate>()
  const packages: PackageLookups = new Map()
  const entries = [...loader.entries()].filter(entry => !entry.options.name.startsWith('cordis:') && !entry.options.group)
  const configured = await pluginPackages(packages, entries.map(entry => [entry.options.name, entry.parent.tree.ctx.baseUrl]))
  for (const [index, entry] of entries.entries()) {
    const info = configured[index]
    const name = info?.manifest.name ?? entry.options.name
    const status = entry.disabled ? 'disabled' : entry.fiber?.state === ACTIVE ? 'live' : 'inert'
    const previous = plugins.get(name)
    if (previous && STATUS_ORDER[previous.status] <= STATUS_ORDER[status]) continue
    plugins.set(name, {
      id: entry.id, name, label: name, status,
      ...(info ? { directory: info.directory, version: info.manifest.version } : {}),
    })
  }

  // Installed bundles/client plugins can exist without a host entry. Ordinary dependencies are omitted.
  const baseUrl = loader.root.ctx.baseUrl
  if (baseUrl?.startsWith('file:')) {
    const profile = await readManifest(fileURLToPath(new URL('.', baseUrl)))
    const bundles = new Set(profile?.dsh?.profile?.bundles ?? [])
    const names = [...new Set([...Object.keys(profile?.dependencies ?? {}), ...bundles])]
    const installed = await pluginPackages(packages, names.map(name => [name, baseUrl]))
    for (const [index, packageName] of names.entries()) {
      const info = installed[index]
      if (!bundles.has(packageName) && !info?.manifest.dsh?.bundle && !info?.manifest.dsh?.client) continue
      const name = info?.manifest.name ?? packageName
      if (plugins.has(name)) continue
      plugins.set(name, {
        id: packageName, name, label: name, status: 'inert',
        ...(info ? { directory: info.directory, version: info.manifest.version } : {}),
      })
    }
  }
  return [...plugins.values()].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name))
}
