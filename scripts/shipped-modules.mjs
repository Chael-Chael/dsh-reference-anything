import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'

/**
 * Modules whose Context members an entry gives to plugin authors. tsc can drop
 * the import that brings them, and then nothing is missing but the types.
 */
const promisedTypes = { 'lib/sdk.d.ts': ['lib/index.d.ts', 'lib/client/source-registry.d.ts'] }

/** The file a relative import opens: as written in JavaScript, its declaration in a .d.ts. */
function importTarget(file, specifier) {
  const target = resolve(dirname(file), specifier)
  if (!/\.d\.[cm]?ts$/u.test(file) || /\.d\.[cm]?ts$/u.test(target)) return target
  return target.replace(/\.([cm]?)[jt]sx?$/u, '.d.$1ts')
}

/** `entries` and every file their relative imports reach, with the imports that open nothing. */
export function followImports(entries) {
  const files = new Set(entries)
  const missing = []
  // A Set also visits the files added while it is being walked.
  for (const file of files) {
    for (const { fileName } of ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles) {
      if (!/^\.\.?\//u.test(fileName)) continue
      const target = importTarget(file, fileName)
      if (existsSync(target)) files.add(target)
      else missing.push({ file, fileName, target })
    }
  }
  return { files, missing }
}

/** Files named by package.json "exports", whatever the condition. */
export function exportedFiles(root) {
  const targets = value => typeof value === 'string' ? [value] : Object.values(value).flatMap(targets)
  return [...new Set(targets(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports))].map(path => resolve(root, path))
}

/** Throws unless every export of the package at `root` exists, all its relative imports resolve and it brings its promised types. */
export function checkExports(root, { notBuiltYet = [] } = {}) {
  const later = new Set(notBuiltYet.map(path => resolve(root, path)))
  const entries = exportedFiles(root).filter(path => !later.has(path))
  const { missing } = followImports(entries.filter(path => existsSync(path) && /\.[cm]?[jt]s$/u.test(path)))
  const problems = [
    ...entries.filter(path => !existsSync(path)).map(path => `package.json exports ${relative(root, path)}, which does not exist`),
    ...missing.map(({ file, fileName }) => `${relative(root, file)} imports ${fileName}, which does not exist`),
    ...entries.filter(existsSync).flatMap(entry => {
      const promised = promisedTypes[relative(root, entry).replaceAll('\\', '/')] ?? []
      const reached = promised.length > 0 ? followImports([entry]).files : new Set()
      return promised.filter(path => !reached.has(resolve(root, path))).map(path => `${relative(root, entry)} does not bring the types of ${path}`)
    }),
  ]
  if (problems.length > 0) throw new Error(`broken package exports:\n  ${[...new Set(problems)].join('\n  ')}`)
}

/**
 * Deletes the compiled browser modules in lib/client that no other shipped file
 * imports; lib/client.js bundles them. The public sdk and its types need a few.
 */
export function pruneClientModules(root) {
  const lib = resolve(root, 'lib')
  const client = resolve(lib, 'client')
  const compiled = readdirSync(lib, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /\.[cm]?[jt]s$/u.test(entry.name)).map(entry => resolve(entry.parentPath, entry.name))
  const isClient = path => !relative(client, path).startsWith('..')
  const exported = new Set(exportedFiles(root))
  const entries = compiled.filter(path => !isClient(path) || exported.has(path))

  // tsc does not emit declarations that are written by hand.
  for (const { target } of followImports(entries).missing) {
    const written = resolve(root, 'src', relative(lib, target))
    if (!isClient(target) || !/\.d\.[cm]?ts$/u.test(target) || !existsSync(written)) continue
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(written, target)
  }

  const { files } = followImports(entries)
  for (const path of compiled) if (isClient(path) && !files.has(path)) rmSync(path)
}

// `node scripts/shipped-modules.mjs [folder]` checks a package that is already built or unpacked.
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  checkExports(resolve(process.argv[2] ?? '.'))
  console.log('all package exports resolve')
}
