import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildStamp } from '../scripts/build-stamp.mjs'

// A throwaway project: these tests never touch the real lib/ or its stamp.
let root
const write = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const stamp = (extra = 'release features') => buildStamp(root, ['src', 'package.json'], extra)
const upToDate = options => stamp().upToDate(options)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'build-skip-'))
  write('src/index.ts', 'export const a = 1')
  write('src/client/view.ts', 'export const b = 1')
  write('package.json', '{}')
  write('node_modules/.pnpm/lock.yaml', 'packages: zod@4.4.3')
  write('lib/index.js', 'built index')
  write('lib/client/view.js', 'built view')
  stamp().write()
})
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

describe('build skip decision', () => {
  it('skips on identical content, also when files are rewritten', () => {
    expect(upToDate()).toBe(true)
    write('src/index.ts', 'export const a = 1')
    write('lib/index.js', 'built index')
    expect(upToDate()).toBe(true)
  })

  it.each([
    ['a changed source', () => write('src/client/view.ts', 'export const b = 2')],
    ['an added source', () => write('src/new.ts', '')],
    ['a removed source', () => rmSync(join(root, 'src/client/view.ts'))],
    ['a renamed source', () => renameSync(join(root, 'src/index.ts'), join(root, 'src/indey.ts'))],
    ['a changed single-file input', () => write('package.json', '{ }')],
    ['other installed dependencies', () => write('node_modules/.pnpm/lock.yaml', 'packages: zod@4.4.4')],
    ['a changed lib/ file', () => write('lib/client/view.js', 'edited view')],
    ['an added lib/ file', () => write('lib/extra.js', '')],
    ['a missing lib/ file', () => rmSync(join(root, 'lib/client/view.js'))],
    ['a missing lib/', () => rmSync(join(root, 'lib'), { recursive: true })],
    ['a corrupt stamp', () => write('node_modules/.cache/dsh-reference-anything/build-stamp', 'garbage')],
    ['a cleared stamp', () => stamp().clear()],
  ])('rebuilds after %s', (_, change) => {
    expect(upToDate()).toBe(true)
    change()
    expect(upToDate()).toBe(false)
  })

  it('rebuilds when the release features differ', () => {
    expect(stamp('other features').upToDate()).toBe(false)
  })

  it('rebuilds with force, without losing the stamp', () => {
    expect(upToDate({ force: true })).toBe(false)
    expect(upToDate()).toBe(true)
  })

  it.each(['link:../dep', 'file:../dep'])('never skips with a %s dependency', spec => {
    write('node_modules/.pnpm/lock.yaml', `version: ${spec}`)
    stamp().write()
    expect(upToDate()).toBe(false)
  })

  it('never skips when the installed lock is missing', () => {
    rmSync(join(root, 'node_modules/.pnpm/lock.yaml'))
    stamp().write()
    expect(upToDate()).toBe(false)
  })

  it('rebuilds when a source changed only during the build', () => {
    const started = stamp()
    started.clear()
    write('src/index.ts', 'export const a = 2')
    started.write()
    // Back to the old sources, but lib/ may hold the edit.
    write('src/index.ts', 'export const a = 1')
    expect(upToDate()).toBe(false)
  })
})
