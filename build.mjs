import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { buildStamp } from './scripts/build-stamp.mjs'
import { loadReleaseFeatures } from './scripts/release-features.mjs'
import { extraZodLocales, zodEnglishOnly } from './scripts/zod-english.mjs'

const outputDirectory = resolve('lib')
const releaseFeatures = loadReleaseFeatures(resolve('docs/release'))

// Install, check and pack each run this build, often on unchanged sources. A
// repeat keeps lib/ when every input and output file still matches the last
// complete build; `--force` always rebuilds.
const inputPaths = [
  'src', 'vendor', 'images/agents', 'images/logo.png', 'images/logo-mono.png',
  'build.mjs', 'scripts/build-stamp.mjs', 'scripts/zod-english.mjs', 'package.json', 'tsconfig.json', 'tsconfig.build.json',
].map(path => resolve(path))
const stamp = buildStamp(resolve('.'), inputPaths, JSON.stringify(releaseFeatures))
if (stamp.upToDate({ force: process.argv.includes('--force') })) {
  console.log('lib/ is up to date; use --force to rebuild')
  process.exit(0)
}

stamp.clear()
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
  // Identifiers keep their names, so error stacks stay readable.
  minifyWhitespace: true,
  minifySyntax: true,
  jsx: 'automatic',
  define: { __REFERENCE_RELEASE_FEATURES__: JSON.stringify(releaseFeatures) },
  loader: { '.svg': 'text' },
  external: clientExternals.filter(name => name !== 'react-dom'),
  // Bundle the small react-dom/client entry shim; the host seeds only react-dom.
  plugins: [zodEnglishOnly, { name: 'host-react-dom', setup(build) {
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
const runtimeRequires = [...clientSource.matchAll(/\brequire\((["'`])(.+?)\1\)/gu)].map(match => match[2])
const unexpectedRequires = [...new Set(runtimeRequires.filter(specifier => !clientExternals.includes(specifier)))]
if (unexpectedRequires.length > 0) {
  throw new Error(`client bundle leaked unregistered runtime modules: ${unexpectedRequires.join(', ')}`)
}
writeFileSync(bundledClient, clientSource)

const extraLocales = extraZodLocales(metafile)
if (extraLocales.length > 0) throw new Error(`client bundle carries unused zod languages: ${extraLocales.join(', ')}`)

// A bundled file outside the digested inputs would make a later skip wrong.
const untracked = Object.keys(metafile.inputs).filter(path => !path.startsWith('<') && !path.includes('node_modules/')
  && !inputPaths.some(input => resolve(path) === input || !relative(input, resolve(path)).startsWith('..')))
if (untracked.length > 0) throw new Error(`add to inputPaths in build.mjs: ${untracked.join(', ')}`)

stamp.write()
