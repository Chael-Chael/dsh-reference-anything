import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listedFiles, root } from './workflow.mjs'

/**
 * Which specs a change needs. Vitest follows imports only, so a file that
 * specs or workers open by path, or a module that is gone, needs every spec.
 */
export function plan(changed, exists) {
  const files = changed.filter(name => !/^docs\/(?!release\/)|^[^/]+\.md$/.test(name) && (exists(name) || !/^tests\/.*\.spec\./.test(name)))
  const outside = files.find(name => !exists(name) || !/^(src|tests|scripts)\/.*\.(tsx?|m?js)$/.test(name))
  if (outside) return { mode: 'all', files, reason: `${outside} is not covered by the import graph` }
  // Windows limits a command line to 32k characters.
  if (files.length > 200) return { mode: 'all', files, reason: `${files.length} files changed` }
  return { mode: files.length ? 'related' : 'none', files }
}

function changedSince(base) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
  const from = git('merge-base', base, 'HEAD').trim()
  return [...new Set(listedFiles(git('diff', '--name-only', '--no-renames', '-z', from) + git('ls-files', '-z', '--others', '--exclude-standard')))]
}

function run(script, args, log) {
  const output = openSync(log, 'w'), started = Date.now()
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(root, 'node_modules', script), ...args], { cwd: root, windowsHide: true, stdio: ['ignore', output, output] })
    child.on('error', fail)
    child.on('exit', code => done({ ok: code === 0, seconds: ((Date.now() - started) / 1000).toFixed(1), log: relative(root, log) }))
  }).finally(() => closeSync(output))
}

async function specs(directory, files) {
  const report = join(directory, files ? 'related.json' : 'all.json')
  const result = await run('vitest/vitest.mjs', [...(files ? ['related', '--run', ...files] : ['run']),
    '--reporter=default', '--reporter=json', `--outputFile.json=${report}`], join(directory, files ? 'related.log' : 'all.log'))
  return { ...result, report: existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : undefined }
}

async function main(argument = 'HEAD') {
  const chosen = argument === 'all' ? { mode: 'all', files: [], reason: 'requested' } : plan(changedSince(argument), name => existsSync(join(root, name)))
  if (chosen.mode === 'none') throw new Error(`No code changed since ${argument}: nothing was tested`)
  const directory = join(root, '.codex-tmp/agent-workflow', `test-${Date.now()}`)
  mkdirSync(directory, { recursive: true })
  const types = run('typescript/bin/tsc', ['-p', 'tsconfig.json', '--noEmit'], join(directory, 'types.log'))
  let { reason } = chosen
  let tests = await specs(directory, reason ? undefined : chosen.files)
  if (!reason && tests.ok && !tests.report?.numTotalTests) {
    reason = 'no spec imports the changed files'
    tests = await specs(directory)
  }
  const typed = await types
  if (!typed.ok) console.log(readFileSync(join(root, typed.log), 'utf8').trim().split('\n').slice(0, 20).join('\n'))
  let unloaded = 0
  for (const file of tests.report?.testResults ?? []) {
    if (file.status === 'failed' && !file.assertionResults.length && ++unloaded) console.log(`FAIL ${relative(root, file.name)}: ${file.message.split('\n')[0]}`)
    for (const test of file.assertionResults) if (test.status === 'failed') console.log(`FAIL ${relative(root, file.name)} > ${test.fullName}\n     ${test.failureMessages[0]?.split('\n')[0] ?? ''}`)
  }
  const counts = tests.report ? `${tests.report.numPassedTests} passed, ${tests.report.numFailedTests} failed, ${tests.report.numPendingTests} skipped${unloaded ? `, ${unloaded} spec file(s) did not load` : ''}` : 'no report'
  console.log(`types ${typed.ok ? 'PASS' : 'FAIL'} ${typed.seconds} s, ${typed.log}`)
  console.log(`tests ${tests.ok ? 'PASS' : 'FAIL'} ${tests.seconds} s, ${reason ? `all specs (${reason})` : `specs importing ${chosen.files.length} changed file(s)`}: ${counts}, ${tests.log}`)
  console.log(`Not run: ${reason ? '' : 'every other spec, '}build, UI. This is feedback while editing; delivery still needs npm run agent:verify.`)
  if (!typed.ok || !tests.ok) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1 })
}
