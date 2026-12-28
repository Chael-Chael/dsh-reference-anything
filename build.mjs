import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { loadReleaseFeatures } from './scripts/release-features.mjs'

const outputDirectory = resolve('lib')
const releaseFeatures = loadReleaseFeatures(resolve('docs/release'))

// Install, check and pack each run this build, often on unchanged sources. The
// stamp lets a repeat keep lib/ when every input and every output file still
// matches the last complete build; `--force` always rebuilds.
const stampPath = resolve('node_modules/.cache/dsh-reference-anything/build-stamp')
const installedLock = resolve('node_modules/.pnpm/lock.yaml')
const inputPaths = [
  'src', 'vendor', 'images/agents', 'images/logo.png', 'images/logo-mono.png',
  'build.mjs', 'package.json', 'tsconfig.json', 'tsconfig.build.json',
].map(path => resolve(path))

function digest(paths, extra = '') {
  const hash = createHash('sha256').update(extra)
  const add = path => {
    if (statSync(path).isDirectory()) for (const name of readdirSync(path).sort()) add(resolve(path, name))
    else {
      const bytes = readFileSync(path)
      hash.update(`\0${relative('.', path)}\0${bytes.length}\0`).update(bytes)
    }
  }
  paths.forEach(add)
  return hash.digest('hex')
}

/** Digest of all inputs, or undefined when the installed dependencies cannot be identified. */
function inputDigest() {
  if (!existsSync(installedLock)) return undefined
  const lock = readFileSync(installedLock, 'utf8')
  // Linked packages change without the lock changing.
  return /\b(?:link|file):/u.test(lock) ? undefined : digest(inputPaths, lock + JSON.stringify(releaseFeatures))
}

const inputs = inputDigest()
if (inputs && !process.argv.includes('--force') && existsSync(stampPath) && existsSync(outputDirectory)
  && readFileSync(stampPath, 'utf8') === `${inputs} ${digest([outputDirectory])}`) {
  console.log('lib/ is up to date; use --force to rebuild')
  process.exit(0)
}

rmSync(stampPath, { force: true })
rmSync(outputDirectory, { recursive: true, force: true })

// Only modules seeded by the DSH browser shell may survive as runtime
// require() calls. Pure wire/grammar packages such as dsh-file-reference must
// be bundled into this external plugin, matching DSH's client build policy.
const clientExternals = [
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-api-session-controller/client',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-primitives',
  'react',
  'react-dom',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'scheduler',
]

const tsc = resolve('node_modules/typescript/bin/tsc')
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { stdio: 'inherit' })

const clientOutputDirectory = resolve(outputDirectory, 'client')
for (const name of readdirSync(clientOutputDirectory)) {
  if (name !== 'index.d.ts') rmSync(resolve(clientOutputDirectory, name), { force: true })
}

const { metafile } = await build({
  metafile: true,
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  sourcemap: false,
  jsx: 'automatic',
  define: { __REFERENCE_RELEASE_FEATURES__: JSON.stringify(releaseFeatures) },
  loader: { '.svg': 'text' },
  external: clientExternals.filter(name => name !== 'react-dom'),
  // Bundle the small react-dom/client entry shim; the host seeds only react-dom.
  plugins: [{ name: 'host-react-dom', setup(build) {
    build.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'react-dom', external: true }))
  } }],
  banner: {
    js: "window.__ModuleLoader__.load({ id: 'dsh-reference-anything', factory: (require) => { var module = { exports: {} }; var exports = module.exports;",
  },
  footer: { js: 'return module.exports; } });' },
})

const logoDataUri = `data:image/png;base64,${readFileSync(resolve('images/logo.png')).toString('base64')}`
const monoLogoDataUri = `data:image/png;base64,${readFileSync(resolve('images/logo-mono.png')).toString('base64')}`
const bundledClient = resolve('lib/client.js')
const clientSource = readFileSync(bundledClient, 'utf8')
  .replaceAll('__REFERENCE_ANYTHING_LOGO_DATA_URI__', logoDataUri)
  .replaceAll('__REFERENCE_ANYTHING_MONO_LOGO_DATA_URI__', monoLogoDataUri)
const runtimeRequires = [...clientSource.matchAll(/require\("([^"]+)"\)/gu)].map(match => match[1])
const unexpectedRequires = [...new Set(runtimeRequires.filter(specifier => !clientExternals.includes(specifier)))]
if (unexpectedRequires.length > 0) {
  throw new Error(`client bundle leaked unregistered runtime modules: ${unexpectedRequires.join(', ')}`)
}
writeFileSync(bundledClient, clientSource)

// A bundled file outside the digested inputs would make a later skip wrong.
const untracked = Object.keys(metafile.inputs).filter(path => !path.startsWith('<') && !path.includes('node_modules/')
  && !inputPaths.some(input => resolve(path) === input || !relative(input, resolve(path)).startsWith('..')))
if (untracked.length > 0) throw new Error(`add to inputPaths in build.mjs: ${untracked.join(', ')}`)

// Sources edited during the build leave no stamp, so the next run rebuilds.
if (inputs && inputs === inputDigest()) {
  mkdirSync(dirname(stampPath), { recursive: true })
  writeFileSync(stampPath, `${inputs} ${digest([outputDirectory])}`)
}
