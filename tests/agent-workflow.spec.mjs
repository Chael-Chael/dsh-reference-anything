import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { plan } from '../scripts/agent/test-changed.mjs'
import { assertRelease, copyFiles, digestFiles, listedFiles, reusableCheck } from '../scripts/agent/workflow.mjs'

const REQUIRED = ['browser', 'desktop', 'packageContents', 'cleanInstall', 'changeReview', 'readme', 'releaseNotes', 'demos']
const CONDITIONAL = ['upgrade', 'redGreen', 'breakCheck', 'ci']
const REPORT = ['A-01', 'A-02', 'A-03', 'A-04', 'A-05', 'A-06', 'A-07', 'A-08', 'A-09', 'A-10', 'A-11', 'A-12', 'E-01'].map(id => `| ${id} | PASS |`).join('\n')

function fixture() {
  const current = { version: '1.0.0', head: 'head', sourceDigest: 'source', buildDigest: 'build', packageHash: 'package', copyDigest: 'copy' }
  const checks = Object.fromEntries([...REQUIRED, ...CONDITIONAL].map((name, index) => [name, { status: 'PASS', ref: `A-${String(index + 1).padStart(2, '0')}` }]))
  const record = {
    schema: 2, version: '1.0.0', head: 'head', sourceDigest: 'source', buildDigest: 'build', copyDigest: 'copy',
    package: { sha256: 'package' }, automatic: { check: 'check.log', sync: 'sync.log', pack: 'pack.log' },
    report: 'docs/testing/releases/1.0.0-acceptance-report.md', checks,
    editorialApproval: { status: 'APPROVED', userMessage: 'Approved this final copy (test fixture)', ref: 'E-01', copyDigest: 'copy' },
  }
  return { current, record }
}

describe('project file listing', () => {
  it('skips the dir/ entry git prints for a nested repository', () => {
    expect(listedFiles('src/a.ts\0.claude/skills/kubai-icons/\0README.md\0')).toEqual(['src/a.ts', 'README.md'])
  })
})

describe('specs for a change', () => {
  const all = () => true
  it('follows imports for modules and specs', () => {
    expect(plan(['src/uri.ts', 'tests/uri.spec.ts', 'README.md', 'docs/development/workflow.md'], all))
      .toEqual({ mode: 'related', files: ['src/uri.ts', 'tests/uri.spec.ts'] })
  })
  it('runs every spec when a changed file is read by path or is gone', () => {
    for (const name of ['package.json', 'cordis.patch.yml', 'locale/en.json', 'docs/release/0.5.2/README.md',
      'opencli-plugin/common.js', 'vendor/chat-import-reader/parsers.mjs', 'scripts/agent/sync-environments.ps1']) {
      expect(plan(['src/uri.ts', name], all), name).toMatchObject({ mode: 'all', reason: expect.stringContaining(name) })
    }
    expect(plan(['src/removed.ts'], () => false).mode).toBe('all')
  })
  it('does not count a change without code as tested', () => {
    expect(plan(['README.md', 'docs/ideas/README.md'], all).mode).toBe('none')
    expect(plan(['tests/removed.spec.ts'], () => false).mode).toBe('none')
  })
})

describe('release evidence gate', () => {
  it('accepts completed checks but rejects changes to code, build, HEAD, version or package', () => {
    const { current, record } = fixture()
    expect(() => assertRelease(record, current, REPORT)).not.toThrow()
    for (const key of ['version', 'head', 'sourceDigest', 'buildDigest', 'packageHash']) {
      expect(() => assertRelease(record, { ...current, [key]: 'changed' }, REPORT)).toThrow()
    }
  })
  it('keeps an approval while the reviewed copy is unchanged, and drops it when the copy changes', () => {
    const { current, record } = fixture()
    // Code changed after approval: the record is re-prepared, the approval of the same copy still holds.
    const code = { ...current, sourceDigest: 'source-2', buildDigest: 'build-2' }
    expect(() => assertRelease({ ...record, sourceDigest: 'source-2', buildDigest: 'build-2' }, code, REPORT)).not.toThrow()
    expect(() => assertRelease(record, { ...current, copyDigest: 'copy-2' }, REPORT)).toThrow(/review again/)
    for (const change of [{ status: 'PENDING' }, { userMessage: '' }, { ref: '' }, { ref: 'E-99' }]) {
      const pending = structuredClone(record)
      Object.assign(pending.editorialApproval, change)
      expect(() => assertRelease(pending, current, REPORT)).toThrow(/editorial/)
    }
  })
  it('does not turn missing, skipped or unreported results into acceptance', () => {
    for (const status of ['NOT_RUN', 'BLOCKED', 'FAIL', 'N/A']) {
      const { current, record } = fixture()
      record.checks.browser.status = status
      expect(() => assertRelease(record, current, REPORT)).toThrow(/browser/)
    }
    const { current, record } = fixture()
    expect(() => assertRelease(record, current, undefined)).toThrow(/report missing/)
    record.checks.desktop.ref = 'A-99'
    expect(() => assertRelease(record, current, REPORT)).toThrow(/desktop: report has no item A-99/)
    record.checks.desktop.ref = ''
    expect(() => assertRelease(record, current, REPORT)).toThrow(/desktop: report item reference required/)
  })
  it('accepts conditional checks as N/A only with a reason', () => {
    for (const name of CONDITIONAL) {
      const { current, record } = fixture()
      record.checks[name] = { status: 'N/A', reason: 'Settings and storage formats did not change' }
      expect(() => assertRelease(record, current, REPORT)).not.toThrow()
      record.checks[name].reason = ''
      expect(() => assertRelease(record, current, REPORT)).toThrow(new RegExp(name))
    }
    const { current, record } = fixture()
    record.automatic.check = ''
    expect(() => assertRelease(record, current, REPORT)).toThrow(/Automatic/)
  })
  it('reuses a passing check only for the exact same candidate and build', () => {
    const last = { head: 'h', sourceDigest: 's', buildDigest: 'b', check: 'check.log' }
    expect(reusableCheck(last, { head: 'h', sourceDigest: 's', buildDigest: 'b' })).toBe(last)
    for (const key of ['head', 'sourceDigest', 'buildDigest']) {
      expect(reusableCheck(last, { head: 'h', sourceDigest: 's', buildDigest: 'b', [key]: 'other' })).toBeUndefined()
    }
    expect(reusableCheck(undefined, { head: 'h', sourceDigest: 's', buildDigest: 'b' })).toBeUndefined()
  })
  it('binds the editorial review to README, release folder and README images only', () => {
    expect(copyFiles(['README.md', 'README_zh-CN.md', 'docs/release/1.0.0/README.md', 'docs/release/1.0.0/demos/a.gif',
      'docs/release/0.9.0/README.md', 'images/hero.png', 'src/index.ts', 'docs/development/workflow.md'], '1.0.0'))
      .toEqual(['README.md', 'README_zh-CN.md', 'docs/release/1.0.0/README.md', 'docs/release/1.0.0/demos/a.gif', 'images/hero.png'])
  })
  it('fingerprints content, paths and deletions independently of input ordering', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dsh-workflow-'))
    try {
      writeFileSync(join(directory, 'a'), 'one'); writeFileSync(join(directory, 'b'), 'two')
      const initial = digestFiles(directory, ['a', 'b'])
      expect(digestFiles(directory, ['b', 'a', 'a'])).toBe(initial)
      writeFileSync(join(directory, 'a'), 'changed')
      expect(digestFiles(directory, ['a', 'b'])).not.toBe(initial)
      rmSync(join(directory, 'a'))
      expect(digestFiles(directory, ['a', 'b'])).not.toBe(initial)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })
})

// Runs the real script; every command that reaches a process, port or profile is replaced by a recorder.
describe.skipIf(process.platform !== 'win32')('environment refresh order', () => {
  const stubs = String.raw`param($Script, $Targets, $PortOwner)
$global:log = @(); $exe = 'D:\Coding\dsh\DeepSeek Harness.exe'
function Note($text) { $global:log += $text }
function New-Desktop($id, $path) { [pscustomobject]@{ Id = $id; Path = $path } | Add-Member -PassThru ScriptMethod CloseMainWindow { Note "close $($this.Id)" } }
function Get-Item { [pscustomobject]@{ LinkType = 'Junction'; Target = @($env:SIM_REPO) } }
function Test-Path { param($LiteralPath) $LiteralPath -notlike '*instances.json' }
function Get-Content { $p = "$env:DSH_HOME/profiles/agent-browser-test".Replace('\', '/')
  @('- id: storage-json', '  config:', "    root: $p/storages", '- id: session-persistence-jsonl', '  config:', "    root: $p/sessions") -join [char]10 }
function Get-CimInstance { [pscustomobject]@{ Name = 'node.exe'; ProcessId = 11; CommandLine = "node $env:APPDATA\npm\node_modules\@deepseek-ai\dsh\lib\bin.js --profile agent-browser-test" } }
function Get-NetTCPConnection { [pscustomobject]@{ OwningProcess = $PortOwner } }
function Get-Process { param($Name) if ($Name -ne 'DeepSeek Harness') { throw 'scans every process' }
  New-Desktop 21 $exe; New-Desktop 22 $exe; New-Desktop 23 'C:\other\DeepSeek Harness.exe' }
function Wait-Process { Note 'wait' }
function Stop-Process { param($Id, [switch]$Force, [Parameter(ValueFromPipeline)]$InputObject) process { Note "stop $(if ($InputObject) { $InputObject.Id } else { $Id })" } }
function Start-Process { param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, $RedirectStandardOutput, $RedirectStandardError, [switch]$PassThru)
  Note "start $(if ($ArgumentList) { 'web' } else { 'desktop' })"
  [pscustomobject]@{ Id = 31; HasExited = $false } | Add-Member -PassThru ScriptMethod Refresh {} }
function Invoke-WebRequest { [pscustomobject]@{ StatusCode = 200 } }
try { . $Script -Targets $Targets | Out-Null } catch { Note "error $_" }
$global:log`
  function refresh(targets, portOwner = 11) {
    const directory = mkdtempSync(join(tmpdir(), 'dsh-sync-'))
    try {
      mkdirSync(join(directory, 'scripts/agent'), { recursive: true })
      const script = join(directory, 'scripts/agent/sync-environments.ps1')
      copyFileSync('scripts/agent/sync-environments.ps1', script)
      writeFileSync(join(directory, 'stubs.ps1'), stubs)
      return execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(directory, 'stubs.ps1'), script, targets, String(portOwner)],
        { encoding: 'utf8', windowsHide: true, env: { ...process.env, SIM_REPO: directory, DSH_HOME: join(directory, 'home') } }).trim().split(/\r?\n/)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  }
  it('starts Web before waiting for Desktop, and stops only this Desktop executable', () => {
    expect(refresh('all')).toEqual(['stop 11', 'start web', 'close 21', 'close 22', 'wait', 'stop 21', 'stop 22', 'start desktop'])
  }, 30_000)
  it('stops nothing when another process owns the port', () => {
    expect(refresh('all', 99)).toEqual(['error Port 3081 belongs to another process; will not stop it'])
  }, 30_000)
})
