import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { checkExports, pruneClientModules } from '../scripts/shipped-modules.mjs'

const roots = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

/** A package as tsc leaves it: every module of src/client compiled into lib/client. */
function compiled(changes = {}) {
  const root = mkdtempSync(join(tmpdir(), 'shipped-modules-')); roots.push(root)
  const files = {
    'package.json': JSON.stringify({ exports: {
      './sdk': { types: './lib/sdk.d.ts', default: './lib/sdk.js' },
      './client': { types: './lib/client/index.d.ts', default: './lib/client.js' },
      './locale/en.json': './locale/en.json',
    } }),
    'locale/en.json': '{}',
    'lib/sdk.js': "export { group } from './client/group.js'\nimport 'zod'\n",
    'lib/sdk.d.ts': "export type {} from './index.ts'\nexport { group } from './client/group.ts'\nexport type { Registry } from './client/source-registry.ts'\n",
    'lib/index.d.ts': 'export {}\n',
    'lib/client/source-registry.d.ts': 'export interface Registry {}\n',
    'lib/search.js': 'export const search = 1\n',
    'lib/client/group.js': "import { search } from '../search.js'\nexport const group = search\n",
    'lib/client/group.d.ts': "import type { Icon } from './icons.tsx'\nexport declare const group: Icon\n",
    'lib/client/icons.js': 'export {}\n',
    'lib/client/icons.d.ts': "export type { Icon } from './vendor/index.js'\n",
    'src/client/vendor/index.d.ts': 'export type Icon = string\n',
    'lib/client/index.js': "import './panel.js'\n",
    'lib/client/index.d.ts': 'export declare const inject: string[]\n',
    'lib/client/panel.js': 'export {}\n',
    'lib/client/panel.d.ts': 'export {}\n',
    ...changes,
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}
const check = root => () => checkExports(root, { notBuiltYet: ['lib/client.js'] })

it('keeps only the browser modules that shipped files import, with their declarations', () => {
  const root = compiled()
  pruneClientModules(root)
  const kept = ['group.js', 'group.d.ts', 'icons.d.ts', 'source-registry.d.ts', 'vendor/index.d.ts', 'index.d.ts']
  const dropped = ['icons.js', 'index.js', 'panel.js', 'panel.d.ts']
  expect(kept.filter(name => !existsSync(join(root, 'lib/client', name)))).toEqual([])
  expect(dropped.filter(name => existsSync(join(root, 'lib/client', name)))).toEqual([])
  expect(check(root)).not.toThrow()
})

it('names an exported file whose import was removed from the package', () => {
  const root = compiled()
  pruneClientModules(root)
  rmSync(join(root, 'lib/client/group.js'))
  expect(check(root)).toThrow(/sdk\.js imports \.\/client\/group\.js, which does not exist/u)
})

it('follows imports below the entry and into declarations', () => {
  const root = compiled()
  pruneClientModules(root)
  rmSync(join(root, 'lib/search.js'))
  rmSync(join(root, 'lib/client/vendor/index.d.ts'))
  expect(check(root)).toThrow(/group\.js imports \.\.\/search\.js/u)
  expect(check(root)).toThrow(/icons\.d\.ts imports \.\/vendor\/index\.js/u)
})

it('reports an export that was never built', () => {
  const root = compiled()
  expect(() => checkExports(root)).toThrow(/exports lib.client\.js, which does not exist/u)
})

it('reports an sdk whose declarations no longer bring ctx.references', () => {
  const root = compiled({ 'lib/sdk.d.ts': "export { group } from './client/group.ts'\nexport type { Registry } from './client/source-registry.ts'\n" })
  pruneClientModules(root)
  expect(check(root)).toThrow(/sdk\.d\.ts does not bring the types of lib\/index\.d\.ts/u)
})
