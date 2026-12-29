import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { DEFAULT_OPENCLI_MAX_STDOUT_BYTES, MIN_ADAPTER_VERSION, OpenCliRunner, parseDaemonStatus, versionAtLeast, type OpenCliRunnerOptions } from '../src/opencli.ts'

/** A runner whose OpenCLI is a real Node process running `source`. */
async function spawned(source: string, options: OpenCliRunnerOptions = {}): Promise<OpenCliRunner> {
  const file = join(await mkdtemp(join(tmpdir(), 'opencli-fake-')), 'fake.mjs')
  await writeFile(file, source, 'utf8')
  return new OpenCliRunner({ ...options, executable: process.execPath, prefixArgs: [file] })
}

type Reply = string | { stdout: string; stderr: string }
/**
 * A runner that answers without a process, for tests about what is sent and how
 * answers are read. The process boundary itself is covered with `spawned`.
 */
function answering(reply: (command: string) => Reply): { runner: OpenCliRunner; commands: string[] } {
  const runner = new OpenCliRunner()
  const commands: string[] = []
  Object.assign(runner, { command: async (args: string[]) => {
    commands.push(args.join(' '))
    const answer = reply(args.join(' '))
    return typeof answer === 'string' ? { stdout: answer, stderr: '' } : answer
  } })
  return { runner, commands }
}
const envelope = (data: unknown) => JSON.stringify({ ok: true, data })
const unexpected = (command: string): never => { throw new Error(`unexpected command: ${command}`) }
const READY_ADAPTER = `dsh-chat-history @${MIN_ADAPTER_VERSION} (chatgpt, claude, deepseek, gemini, grok, kimi)`
const IMPORT_WARNING = "⚠ Plugin dsh-chat-history/chatgpt.js: Cannot find package '@jackwener/opencli'"

describe('OpenCLI process boundary', () => {
  it.concurrent('passes a malicious conversation id as data, without a shell', async () => {
    const runner = await spawned(`process.stdout.write(JSON.stringify([{conversationId:process.argv[4],role:'user',text:'ok'}]))`)
    const id = 'x; Write-Output PWNED'
    expect((await runner.detail('chatgpt', id))[0]?.conversationId).toBe(id)
  })

  it.concurrent.each([
    ['DSH_ACCOUNT_SCOPE_MISMATCH: wrong account', 'PROVIDER_ACCOUNT_MISMATCH'],
    ['DSH_ATTACHMENT_TOO_LARGE: attachment exceeds maxBytes', 'ATTACHMENT_TOO_LARGE'],
    ['DSH_PROVIDER_RATE_LIMIT: provider rate limit reached', 'PROVIDER_RATE_LIMIT'],
  ])('classifies the adapter refusal %s', async (stderr, code) => {
    const runner = await spawned(`process.stderr.write(${JSON.stringify(stderr)});process.exit(1)`)
    await expect(runner.attachment('chatgpt', '/files/a', 'a.bin', 10, undefined, 'scope')).rejects.toMatchObject({ code })
  })

  it.concurrent.each([
    ['the same provider', 'chatgpt'],
    ['different providers', 'claude'],
  ] as const)('runs commands for %s concurrently', async (_name, second) => {
    // Neither process ends before both are alive.
    const runner = await spawned(`
      const { mkdir, readdir, writeFile } = await import('node:fs/promises')
      const { fileURLToPath } = await import('node:url')
      const markers = fileURLToPath(new URL('./markers/', import.meta.url))
      await mkdir(markers, { recursive: true })
      await writeFile(markers + process.pid, '')
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        if ((await readdir(markers)).length === 2) { process.stdout.write('[]'); process.exit(0) }
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      process.stderr.write('commands were serialized'); process.exit(78)
    `)
    await expect(Promise.all([runner.history('chatgpt'), runner.history(second)])).resolves.toEqual([[], []])
  }, 20_000)

  it.concurrent('enforces the stdout cap', async () => {
    const runner = await spawned(`process.stdout.write('['+' '.repeat(10000)+']')`, { maxStdoutBytes: 1000 })
    await expect(runner.history('chatgpt')).rejects.toMatchObject({ code: 'OPENCLI_OUTPUT_TOO_LARGE' })
  })

  it.concurrent('enforces the provider timeout', async () => {
    const runner = await spawned(`setTimeout(()=>process.stdout.write('[]'), 5000)`, { timeoutMs: 50 })
    await expect(runner.history('chatgpt')).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' })
  })

  it.concurrent('reports health probes independently', async () => {
    const runner = await spawned(`
      const args=process.argv.slice(2).join(' ')
      if(args==='--version') process.stdout.write('2.0.3')
      else if(args==='daemon status'){process.stderr.write('bridge offline');process.exitCode=1}
      else if(args==='plugin list') process.stdout.write('opencli-plugin-dsh-chat-history')
      else if(args==='doctor'){process.stderr.write('connectivity failed');process.exitCode=1}
    `)
    expect(await runner.health()).toMatchObject({
      version: '2.0.3', daemon: '', pluginInstalled: true, daemonError: 'bridge offline',
      daemonRunning: false, extensionConnected: false, extensionState: 'daemon-offline', connectivityOk: false,
      opencliCompatible: true, adapterCompatible: false, doctorError: 'connectivity failed',
    })
  }, 10_000)

  // Changes this process's environment, so it does not run beside the others.
  it('pins OpenCLI subprocesses and browser commands to background even when the environment requests foreground', async () => {
    const runner = await spawned(`
      const args=process.argv.slice(2)
      if(process.env.OPENCLI_WINDOW!=='background'||args[0]!=='dsh-chatgpt'||args[1]!=='history-all'||args[2]!=='--site-session'||args[3]!=='ephemeral'||args[4]!=='--window'||args[5]!=='background') process.exit(78)
      process.stdout.write('[]')
    `)
    const previous = process.env.OPENCLI_WINDOW
    process.env.OPENCLI_WINDOW = 'foreground'
    try {
      await expect(runner.history('chatgpt')).resolves.toEqual([])
    } finally {
      if (previous === undefined) delete process.env.OPENCLI_WINDOW
      else process.env.OPENCLI_WINDOW = previous
    }
  })

  it('reserves enough stdout for a base64-encoded 25 MiB attachment', () => {
    expect(new OpenCliRunner().maxStdoutBytes).toBe(DEFAULT_OPENCLI_MAX_STDOUT_BYTES)
    expect(DEFAULT_OPENCLI_MAX_STDOUT_BYTES).toBeGreaterThan(Math.ceil(25 * 1024 * 1024 * 4 / 3))
  })
})

describe('OpenCLI adapter commands', () => {
  it('reads 2.0 envelopes through the index, body, and attachment boundaries', async () => {
    const { runner } = answering(command => envelope(
      command.includes(' sync-index ') ? [{ kind: 'identity', identity: 'account' }, { kind: 'conversation', id: 'c1', title: 'test', url: 'https://example.com/c1' }]
        : command.includes(' detail ') ? [{ conversationId: 'c1', role: 'assistant', text: 'body' }]
          : [{ attachmentId: 'file', status: 'available' }]))
    const index = await runner.syncIndex('chatgpt')
    expect(index.rows).toMatchObject([{ id: 'c1' }])
    expect(index.accountScope).toHaveLength(64)
    await expect(runner.detail('chatgpt', 'c1')).resolves.toMatchObject([{ text: 'body' }])
    await expect(runner.attachment('chatgpt', 'file', 'unused', 10)).resolves.toMatchObject({ status: 'available' })
  })

  it.each([{ ok: false, data: [] }, { ok: true, data: {} }, { ok: true, data: [null] }])('rejects invalid 2.0 data: %j', async value => {
    await expect(answering(() => JSON.stringify(value)).runner.history('chatgpt')).rejects.toMatchObject({ code: 'OPENCLI_CONFIGURATION' })
  })

  it('passes the expected account scope to detail and attachment reads', async () => {
    const { runner, commands } = answering(command => JSON.stringify(command.includes(' detail ')
      ? [{ conversationId: 'c1', role: 'user', text: 'ok' }] : [{ attachmentId: '/files/a', status: 'available' }]))
    expect((await runner.detail('chatgpt', 'c1', undefined, 'scope'))[0]?.conversationId).toBe('c1')
    await expect(runner.attachment('chatgpt', '/files/a', 'a.bin', 10, undefined, 'scope')).resolves.toMatchObject({ attachmentId: '/files/a', status: 'available' })
    expect(commands).toEqual([
      expect.stringMatching(/^dsh-chatgpt detail c1 --accountScope scope /),
      expect.stringMatching(/^dsh-chatgpt attachment \/files\/a --output a\.bin --maxBytes 10 --accountScope scope /),
    ])
  })

  it('parses account identity and history from one sync-index command', async () => {
    const { runner, commands } = answering(() => JSON.stringify([
      { kind: 'identity', identity: 'account-1', sinceApplied: '2026-08-18T00:00:00.000Z' },
      { kind: 'conversation', id: 'c1', title: 'One', url: 'https://example.test/c1', createdAt: '', updatedAt: '2026-08-18T01:02:03.004Z', messageCount: 2, cursor: '', partial: false },
    ]))
    const index = await runner.syncIndex('chatgpt', undefined, '2026-08-18T00:00:00.000Z', 'old-scope')
    expect(index.accountScope).toMatch(/^[a-f0-9]{64}$/)
    expect(index.sinceApplied).toBe('2026-08-18T00:00:00.000Z')
    expect(index.rows).toEqual([expect.objectContaining({ provider: 'chatgpt', id: 'c1', title: 'One' })])
    expect(commands).toEqual([expect.stringMatching(/^dsh-chatgpt sync-index --since 2026-08-18T00:00:00\.000Z --accountScope old-scope /)])
  })

  it('accepts a valid empty full listing so deleted remote rows can be retired', async () => {
    const index = await answering(() => JSON.stringify([{ kind: 'identity', identity: 'account-1', sinceApplied: '' }])).runner.syncIndex('chatgpt')
    expect(index.rows).toEqual([])
    expect(index.sinceApplied).toBe('')
  })
})

describe('OpenCLI health, profiles and adapter install', () => {
  /** Answers of a healthy OpenCLI in the text format of 1.x executables. */
  const healthyText = (command: string): string => command === '--version' ? '2.0.3'
    : command === 'daemon status' ? 'Daemon: running (PID 1)\nVersion: v1.8.6\nExtension: connected'
      : command === 'plugin list' ? READY_ADAPTER
        : command === 'doctor' ? '[OK] Connectivity: connected in 0.2s' : unexpected(command)

  it('parses 2.0 health and profile envelopes', async () => {
    const { runner } = answering(command => command === '--version' ? '2.0.3' : envelope(
      command === 'daemon status' ? { running: true, daemonVersion: '2.0.3', extensionConnected: true, extensionVersion: '1.0.25', profiles: [{}] }
        : command === 'plugin list' ? [{ name: 'dsh-chat-history', version: MIN_ADAPTER_VERSION, commands: ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi'] }]
          : command === 'doctor' ? { connectivity: { ok: true } }
            : { profiles: [{ contextId: 'test-profile', alias: 'work', connected: true, default: true }] }))
    await expect(runner.health()).resolves.toMatchObject({ version: '2.0.3', daemonStale: false,
      extensionConnected: true, connectivityOk: true, adapterCompatible: true, pluginVersion: MIN_ADAPTER_VERSION })
    await expect(runner.profiles()).resolves.toEqual([{ id: 'test-profile', alias: 'work', connected: true, isDefault: true }])
  })

  it.each([false, true])('uses doctor compatibility independently of extension age: incompatible=%s', async incompatible => {
    const { runner } = answering(command => command === '--version' ? '2.0.3' : envelope(
      command === 'daemon status' ? { running: true, daemonVersion: '2.0.3', extensionConnected: true, extensionVersion: '1.0.24' }
        : command === 'doctor' ? { connectivity: { ok: true }, latestExtensionVersion: '1.0.25', issues: incompatible ? ['CLI version incompatible with extension: requires CLI >=3.0.0'] : [] }
          : []))
    await expect(runner.health()).resolves.toMatchObject({ extensionUpdateAvailable: true,
      latestExtensionVersion: '1.0.25', extensionCompatible: !incompatible })
    expect((await runner.quickHealth()).extensionCompatible).toBeUndefined()
  })

  it('checks OpenCLI viability without launching a provider site command', async () => {
    const { runner, commands } = answering(healthyText)
    await expect(runner.health()).resolves.toMatchObject({ connectivityOk: true, pluginInstalled: true, adapterCompatible: true })
    expect(commands.sort()).toEqual(['--version', 'daemon status', 'doctor', 'plugin list'])
  })

  it('checks local bridge and adapter state without running doctor', async () => {
    const { runner, commands } = answering(healthyText)
    await expect(runner.quickHealth()).resolves.toMatchObject({
      extensionConnected: true, connectivityChecked: false, connectivityOk: false,
      pluginInstalled: true, adapterCompatible: true,
    })
    expect(commands).not.toContain('doctor')
  })

  it('treats a successful plugin listing with adapter import warnings as broken', async () => {
    const { runner } = answering(command => command === 'plugin list' ? { stdout: READY_ADAPTER, stderr: IMPORT_WARNING } : healthyText(command))
    await expect(runner.health()).resolves.toMatchObject({
      pluginInstalled: true, adapterCommandsReady: false, adapterCompatible: false,
      pluginError: expect.stringContaining("Cannot find package '@jackwener/opencli'"),
    })
  })

  it('repairs an already registered adapter and verifies that it loads', async () => {
    let repaired = false
    const { runner, commands } = answering(command => {
      if (command === 'plugin list') return { stdout: READY_ADAPTER, stderr: repaired ? '' : IMPORT_WARNING }
      if (command !== 'plugin update dsh-chat-history') return unexpected(command)
      repaired = true
      return ''
    })
    await expect(runner.installPlugin('file:///adapter')).resolves.toBeUndefined()
    expect(commands).toEqual(['plugin list', 'plugin update dsh-chat-history', 'plugin list'])
  })

  it('installs a missing adapter and verifies that it loads', async () => {
    let installed = false
    const { runner, commands } = answering(command => {
      if (command === 'plugin list') return installed ? READY_ADAPTER : ''
      if (command !== 'plugin install file:///adapter') return unexpected(command)
      installed = true
      return ''
    })
    await expect(runner.installPlugin('file:///adapter')).resolves.toBeUndefined()
    expect(commands).toEqual(['plugin list', 'plugin install file:///adapter', 'plugin list'])
  })

  it('detects stale daemon, live connectivity, and adapter compatibility independently', async () => {
    const { runner } = answering(command => command === 'daemon status' ? 'Daemon: running (PID 1)\nVersion: v1.8.5\nExtension: connected (v1.0.22)'
      : command === 'plugin list' ? READY_ADAPTER.replace(MIN_ADAPTER_VERSION, '0.2.6') : healthyText(command))
    expect(await runner.health()).toMatchObject({
      opencliCompatible: true, daemonVersion: '1.8.5', daemonStale: true,
      connectivityOk: true, pluginVersion: '0.2.6', pluginInstalled: true, adapterCommandsReady: true, adapterCompatible: false,
    })
  })

  it('discovers connected and saved Browser Bridge profiles', async () => {
    const { runner } = answering(() => 'Connected Browser Bridge profiles\n\n  abc work default — connected v1.0.22\n\nDisconnected saved profiles:\n  xyz personal — not connected\n')
    expect(await runner.profiles()).toEqual([
      { id: 'abc', alias: 'work', connected: true, isDefault: true },
      { id: 'xyz', alias: 'personal', connected: false, isDefault: false },
    ])
  })
})

describe('parseDaemonStatus', () => {
  it('parses a connected extension with a version', () => {
    expect(parseDaemonStatus([
      'Daemon: running (PID 1234)',
      'Version: 1.8.6',
      'Extension: connected (v1.0.22)',
      'Port: 19825',
    ].join('\n'))).toEqual({
      daemonRunning: true, extensionState: 'connected', extensionConnected: true, extensionVersion: '1.0.22',
    })
  })

  it('treats a stale daemon as running', () => {
    expect(parseDaemonStatus('Daemon: stale (PID 9)\nExtension: connected (version unknown)')).toEqual({
      daemonRunning: true, extensionState: 'connected', extensionConnected: true,
    })
  })

  it('parses a connected extension without a version', () => {
    expect(parseDaemonStatus('Daemon: running (PID 1)\nExtension: connected (version unknown)')).toMatchObject({
      daemonRunning: true, extensionConnected: true, extensionState: 'connected',
    })
    expect(parseDaemonStatus('Daemon: running (PID 1)\nExtension: connected (version unknown)').extensionVersion).toBeUndefined()
  })

  it('parses multiple profiles with none selected', () => {
    expect(parseDaemonStatus('Daemon: running (PID 1)\nExtension: 2 profiles connected, none selected — run `opencli profile use <name>`')).toEqual({
      daemonRunning: true, extensionState: 'profile-required', extensionConnected: false, profileCount: 2,
    })
  })

  it('parses a disconnected requested profile', () => {
    expect(parseDaemonStatus('Daemon: running (PID 1)\nExtension: requested profile not connected — run `opencli profile use <name>`')).toMatchObject({
      daemonRunning: true, extensionState: 'profile-disconnected', extensionConnected: false,
    })
  })

  it('parses a plain disconnected extension', () => {
    expect(parseDaemonStatus('Daemon: running (PID 1)\nExtension: disconnected')).toMatchObject({
      daemonRunning: true, extensionState: 'disconnected', extensionConnected: false,
    })
  })

  it('parses a not-running daemon, including its single-line output', () => {
    expect(parseDaemonStatus('Daemon: not running')).toEqual({
      daemonRunning: false, extensionState: 'daemon-offline', extensionConnected: false,
    })
  })

  it('degrades empty output to daemon-offline', () => {
    expect(parseDaemonStatus('')).toEqual({
      daemonRunning: false, extensionState: 'daemon-offline', extensionConnected: false,
    })
  })
})

describe('version compatibility', () => {
  it('compares stable semantic versions numerically', () => {
    expect(versionAtLeast('v1.8.6', '1.8.6')).toBe(true)
    expect(versionAtLeast('1.10.0', '1.8.6')).toBe(true)
    expect(versionAtLeast('1.8.5', '1.8.6')).toBe(false)
    expect(versionAtLeast('', '1.8.6')).toBe(false)
  })
})
