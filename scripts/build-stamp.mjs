import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

/**
 * Decides whether lib/ already is the output of exactly the current inputs.
 * The stamp holds a digest of every input and of every output file, written
 * after the last complete build of `root`.
 */
export function buildStamp(root, inputPaths, extra = '') {
  const stampPath = resolve(root, 'node_modules/.cache/dsh-reference-anything/build-stamp')
  const installedLock = resolve(root, 'node_modules/.pnpm/lock.yaml')
  const outputDirectory = resolve(root, 'lib')

  function digest(paths, seed = '') {
    const hash = createHash('sha256').update(seed)
    const add = path => {
      if (statSync(path).isDirectory()) for (const name of readdirSync(path).sort()) add(resolve(path, name))
      else {
        const bytes = readFileSync(path)
        hash.update(`\0${relative(root, path)}\0${bytes.length}\0`).update(bytes)
      }
    }
    paths.forEach(add)
    return hash.digest('hex')
  }

  /** Undefined when the installed dependencies cannot be identified. */
  function inputDigest() {
    if (!existsSync(installedLock)) return undefined
    const lock = readFileSync(installedLock, 'utf8')
    // Linked packages change without the lock changing.
    return /\b(?:link|file):/u.test(lock) ? undefined : digest(inputPaths.map(path => resolve(root, path)), lock + extra)
  }

  const inputs = inputDigest()
  return {
    upToDate: ({ force = false } = {}) => Boolean(inputs) && !force && existsSync(stampPath) && existsSync(outputDirectory)
      && readFileSync(stampPath, 'utf8') === `${inputs} ${digest([outputDirectory])}`,
    clear: () => rmSync(stampPath, { force: true }),
    /** Sources edited during the build leave no stamp, so the next run rebuilds. */
    write() {
      if (!inputs || inputs !== inputDigest()) return
      mkdirSync(dirname(stampPath), { recursive: true })
      writeFileSync(stampPath, `${inputs} ${digest([outputDirectory])}`)
    },
  }
}
