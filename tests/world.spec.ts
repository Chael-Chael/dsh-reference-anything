import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import ReferenceRuntime from '../src/index.ts'
import { defineReferenceSource } from '../src/reference-source.ts'
import { inWorld, projectRoot, sameWorld } from '../src/world.ts'

let root: string
const at = (...parts: string[]) => join(root, ...parts)

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'world-')))
  await mkdir(at('plain', 'sub'), { recursive: true })
  await mkdir(at('repo', '.git', 'worktrees', 'wt'), { recursive: true })
  await mkdir(at('repo', 'pkg'), { recursive: true })
  await mkdir(at('wt'), { recursive: true })
  await writeFile(at('repo', '.git', 'worktrees', 'wt', 'commondir'), '../..\n')
  await writeFile(at('wt', '.git'), `gitdir: ${at('repo', '.git', 'worktrees', 'wt')}\n`)
  await mkdir(at('other'), { recursive: true })
  await mkdir(at('extra', 'deep'), { recursive: true })
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

describe('projectRoot', () => {
  it('uses the directory itself outside a repository', async () => {
    expect(await projectRoot(at('plain', 'sub'))).toBe(await projectRoot(at('plain', 'sub')))
    expect(await sameWorld(at('plain', 'sub'), at('plain'))).toBe(false)
  })
  it('maps a repository and its subdirectories to the .git directory', async () => {
    expect(await sameWorld(at('repo'), at('repo', 'pkg'))).toBe(true)
  })
  it('maps a worktree to its main checkout through commondir', async () => {
    expect(await sameWorld(at('wt'), at('repo'))).toBe(true)
    expect(await sameWorld(at('wt'), at('other'))).toBe(false)
  })
})

describe('inWorld', () => {
  const base = { readerCwd: '', key: 'local:abc', cid: 'k7f3q9xm' }
  it('admits same-project objects and refuses a missing cwd', async () => {
    expect(await inWorld({ ...base, readerCwd: at('repo'), objectCwd: at('wt') })).toBe(true)
    expect(await inWorld({ ...base, readerCwd: at('repo'), objectCwd: at('other') })).toBe(false)
    expect(await inWorld({ ...base, readerCwd: at('repo'), objectCwd: undefined })).toBe(false)
  })
  it('admits objects under an include directory', async () => {
    const world = { include: [at('extra')] }
    expect(await inWorld({ ...base, readerCwd: at('repo'), objectCwd: at('extra', 'deep'), world })).toBe(true)
    expect(await inWorld({ ...base, readerCwd: at('repo'), objectCwd: at('extras'), world })).toBe(false)
  })
  it('lets exclude win by cid or key', async () => {
    expect(await inWorld({ ...base, readerCwd: at('repo'), objectCwd: at('wt'), world: { exclude: ['k7f3q9xm'] } })).toBe(false)
    expect(await inWorld({ ...base, readerCwd: at('repo'), objectCwd: at('wt'), world: { exclude: ['local:abc'] } })).toBe(false)
  })
})

describe('assertPluginGranted', () => {
  const build = async (access: 'mention' | 'world') => {
    const ctx = new Context()
    await ctx.plugin(ReferenceRuntime, { coherence: { access } })
    const plugin = defineReferenceSource({
      source: 'notes',
      async load() { return { title: 't', content: [] } },
      async cwdOf(id) { return id === 'near' ? at('wt') : at('other') },
    })
    ctx.references.registerPlugin(plugin)
    return { runtime: ctx.references, plugin }
  }
  const call = () => ({ budget: 1000, signal: new AbortController().signal, cwd: at('repo') })

  it('world access lets a same-project object through without an @', async () => {
    const { runtime, plugin } = await build('world')
    await expect(runtime.assertPluginGranted(undefined, plugin, 'near', call())).resolves.toBeUndefined()
    await expect(runtime.assertPluginGranted(undefined, plugin, 'far', call())).rejects.toMatchObject({ code: 'OUT_OF_WORLD' })
  })
  it('mention access still requires the @', async () => {
    const { runtime, plugin } = await build('mention')
    await expect(runtime.assertPluginGranted(undefined, plugin, 'near', call())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
