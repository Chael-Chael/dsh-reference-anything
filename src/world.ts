/**
 * The world of a session: the objects that belong to the same project.
 *
 * Two working directories are one project when their git common directory is the same (a worktree shares its main
 * checkout's). Pure file-system reads, no git process; results are cached per directory.
 *
 * @module dsh-reference-anything/world
 */

import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve, sep } from 'node:path'

const cache = new Map<string, Promise<string>>()

const normal = (path: string): string => {
  const value = resolve(path)
  return process.platform === 'win32' ? value.toLowerCase() : value
}

async function find(start: string): Promise<string> {
  for (let dir = start; ; dir = dirname(dir)) {
    const git = resolve(dir, '.git')
    const info = await stat(git).catch(() => undefined)
    if (info?.isDirectory()) return normal(git)
    if (info?.isFile()) {
      const text = await readFile(git, 'utf8').catch(() => '')
      const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1]
      if (gitdir) {
        const target = isAbsolute(gitdir) ? gitdir : resolve(dir, gitdir)
        const common = (await readFile(resolve(target, 'commondir'), 'utf8').catch(() => '')).trim()
        return normal(common ? (isAbsolute(common) ? common : resolve(target, common)) : target)
      }
    }
    if (dirname(dir) === dir) return normal(start)
  }
}

/** The project root key of a directory: its git common directory, or the directory itself outside a repository. */
export function projectRoot(dir: string): Promise<string> {
  const key = normal(dir)
  let found = cache.get(key)
  if (!found) { found = find(resolve(dir)); cache.set(key, found) }
  return found
}

/** Forget cached roots (tests, or after a checkout changes shape). */
export function clearWorldCache(): void { cache.clear() }

/** Whether two working directories belong to one project. */
export async function sameWorld(a: string, b: string): Promise<boolean> {
  return (await projectRoot(a)) === (await projectRoot(b))
}

/** User-configured adjustments to a world. */
export interface WorldConfig { include?: string[]; exclude?: string[] }

const under = (dir: string, parent: string): boolean => {
  const child = normal(dir), base = normal(parent)
  return child === base || child.startsWith(base.endsWith(sep) ? base : base + sep)
}

/** Whether an object is a member of the reader's world. A missing `objectCwd` is never a member. */
export async function inWorld(input: { readerCwd: string; objectCwd: string | undefined; key: string; cid?: string; world?: WorldConfig }): Promise<boolean> {
  const { world = {}, objectCwd } = input
  if (world.exclude?.some(entry => entry === input.key || (input.cid !== undefined && entry === input.cid))) return false
  if (!objectCwd) return false
  if (await sameWorld(input.readerCwd, objectCwd)) return true
  return !!world.include?.some(dir => under(objectCwd, dir))
}
