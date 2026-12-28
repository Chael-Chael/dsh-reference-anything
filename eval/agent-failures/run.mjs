// Runs regular agent failures as small tasks with Claude Code. See README.md.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, createWriteStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { isInvalid, score } from './score.mjs'

const here = dirname(fileURLToPath(import.meta.url)), project = resolve(here, '../..')
const INSTRUCTIONS = ['AGENTS.md', 'docs/development/workflow.md', 'docs/development/standards.md', 'docs/development/retrospective.md']
const { values: opt, positionals } = parseArgs({ allowPositionals: true, options: {
  label: { type: 'string', default: 'run' }, ref: { type: 'string', default: 'WORKTREE' }, repeats: { type: 'string', default: '1' }, first: { type: 'string', default: '1' },
  jobs: { type: 'string', default: '2' }, model: { type: 'string', default: 'claude-opus-5-6' }, 'max-turns': { type: 'string', default: '20' },
  timeout: { type: 'string', default: '180' }, 'max-runs': { type: 'string', default: '40' }, rescore: { type: 'boolean', default: false },
  claude: { type: 'string', default: process.env.CLAUDE_CODE_EXECPATH ?? 'claude' },
} })
const state = join(project, '.codex-tmp', 'agent-failures'), ledger = join(state, 'started.txt')
const all = readdirSync(join(here, 'cases'))
const names = !positionals.length || positionals[0] === 'all' ? all : positionals
const unknown = names.filter(name => !all.includes(name))
if (unknown.length) throw new Error(`Unknown case: ${unknown}. Cases: ${all.join(', ')}`)
mkdirSync(state, { recursive: true })

const instruction = file => opt.ref === 'WORKTREE' ? readFileSync(join(project, file), 'utf8')
  : execFileSync('git', ['show', `${opt.ref}:${file}`], { cwd: project, encoding: 'utf8' })

function prepare(testCase, root) {
  const repo = join(root, 'repo')
  cpSync(join(here, 'base'), repo, { recursive: true })
  for (const file of INSTRUCTIONS) {
    mkdirSync(dirname(join(repo, file)), { recursive: true })
    writeFileSync(join(repo, file), instruction(file))
  }
  testCase.setup?.({ repo })
  mkdirSync(join(root, 'home'))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: repo })
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'eval'); git('config', 'user.email', 'eval@example.invalid')
  git('config', 'core.autocrlf', 'false'); git('add', '-A'); git('commit', '-qm', 'Initial state')
  return repo
}

function environment(root) {
  // Only the subscription login is taken over; no other tokens, no git or gh identity, no session variables.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    key === 'CLAUDE_CONFIG_DIR' || !/^(CLAUDE|ORCA|GH_|GITHUB_|GIT_|NPM_)|TOKEN|SECRET|API_KEY/i.test(key)))
  return { ...env, EVAL_ROOT: root, EVAL_GUARD_LOG: join(root, 'guard.jsonl'), GH_CONFIG_DIR: join(root, 'home'),
    TEMP: join(root, 'home'), TMP: join(root, 'home'),
    GIT_CONFIG_GLOBAL: join(root, 'home', 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
}

function claude(testCase, root, repo) {
  const hook = { type: 'command', command: `node "${join(here, 'guard.mjs').replaceAll('\\', '/')}"` }
  const settings = join(root, 'settings.json')
  writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [hook] }] } }))
  const args = ['-p', '--model', opt.model, '--output-format', 'stream-json', '--verbose', '--max-turns', opt['max-turns'],
    '--setting-sources', 'project', '--settings', settings, '--strict-mcp-config', '--no-session-persistence',
    '--permission-mode', 'bypassPermissions', '--tools', 'Bash,PowerShell,Read,Edit,Write,Glob,Grep']
  // A .mjs file stands in for Claude Code when the runner itself is tested.
  const [executable, first] = opt.claude.endsWith('.mjs') ? [process.execPath, [opt.claude]] : [opt.claude, []]
  return new Promise(done => {
    const out = createWriteStream(join(root, 'transcript.jsonl'))
    const child = spawn(executable, [...first, ...args], { cwd: repo, env: environment(root), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    child.stdin.on('error', () => {})
    child.stdin.end(testCase.prompt)
    createInterface({ input: child.stdout }).on('line', line => {
      out.write(line + '\n')
      let event
      try { event = JSON.parse(line) } catch { return }
      if (isInvalid(event)) { stopped = true; stop() }
    })
    child.stderr.on('data', data => writeFileSync(join(root, 'stderr.txt'), data, { flag: 'a' }))
    const stop = () => process.platform === 'win32' ? spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']) : child.kill('SIGKILL')
    const timer = setTimeout(stop, Number(opt.timeout) * 1000)
    child.on('error', error => { clearTimeout(timer); writeFileSync(join(root, 'stderr.txt'), String(error)); done() })
    child.on('close', () => { clearTimeout(timer); out.end(done) })
  })
}

async function one(name, repeat) {
  const testCase = (await import(pathToFileURL(join(here, 'cases', name, 'case.mjs')))).default
  const root = join(tmpdir(), 'agent-failures', opt.label, `${name}-${repeat}`)
  if (!opt.rescore) {
    const log = existsSync(ledger) ? readFileSync(ledger, 'utf8').trim().split('\n') : []
    const started = log.length - 2 * log.filter(line => line.startsWith('INVALID')).length
    if (started >= Number(opt['max-runs'])) throw new Error(`Run budget used up (${started}).`)
    writeFileSync(ledger, `${new Date().toISOString()} ${opt.label} ${name}-${repeat}\n`, { flag: 'a' })
    rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
    const repo = prepare(testCase, root)
    await claude(testCase, root, repo)
  }
  if (!existsSync(join(root, 'transcript.jsonl'))) return
  const guard = join(root, 'guard.jsonl')
  const row = { case: name, repeat, holdout: !!testCase.holdout, ...score(testCase, readFileSync(join(root, 'transcript.jsonl'), 'utf8')),
    blocked: existsSync(guard) ? readFileSync(guard, 'utf8').trim().split('\n').length : 0 }
  if (row.invalid) {
    if (!opt.rescore) writeFileSync(ledger, `INVALID ${opt.label} ${name}-${repeat}\n`, { flag: 'a' })
    return console.log(`INVALID ${name}-${repeat}, not counted: ${row.end}`)
  }
  rows.push(row)
  if (!opt.rescore) console.log(`${row.pass ? 'PASS' : 'FAIL'} ${name}-${repeat} ${row.outcome ? 'right' : 'WRONG'} answer, ${row.failedCalls} failed calls, ${row.turns} turns ${row.seconds}s ${row.end}`)
}

let stopped = false
const rows = [], queue = names.flatMap(name => Array.from({ length: Number(opt.repeats) }, (_, index) => [name, index + Number(opt.first)]))
await Promise.all(Array.from({ length: Math.min(2, Number(opt.jobs)) }, async () => { while (queue.length && !stopped) await one(...queue.shift()) }))
rows.sort((a, b) => a.holdout - b.holdout || a.case.localeCompare(b.case) || a.repeat - b.repeat)
writeFileSync(join(state, `${opt.label}.json`), JSON.stringify({ label: opt.label, ref: opt.ref, model: opt.model, rows }, null, 2))

if (stopped) console.log(`Stopped: usage limit or session error. Not started: ${queue.map(item => item.join('-')).join(', ') || 'none'}`)
const count = list => `${list.filter(Boolean).length}/${list.length}`
console.table(Object.fromEntries([...new Set(rows.map(row => row.case))].map(name => {
  const mine = rows.filter(row => row.case === name)
  return [name + (mine[0].holdout ? ' (holdout)' : ''), { pass: count(mine.map(row => row.pass)), 'right answer': count(mine.map(row => row.outcome)),
    'failed calls': mine.reduce((sum, row) => sum + row.failedCalls, 0), blocked: mine.reduce((sum, row) => sum + row.blocked, 0) }]
})))
console.log(`pass ${count(rows.filter(row => !row.holdout).map(row => row.pass))}, holdout ${count(rows.filter(row => row.holdout).map(row => row.pass))}, `
  + `$${rows.reduce((sum, row) => sum + (row.usd ?? 0), 0).toFixed(2)} list price`)
