import { execFile } from 'node:child_process'
import { cp, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { removeTemp } from './helpers/temp.ts'

// OpenCLI 2.2.0 removed `opencli plugin`, which installs our adapters: ChatGPT, Claude, Gemini and Grok
// would stop working while tests with a fake executable still pass. This runs the bundled OpenCLI in a folder of its own.
it('installs our adapters into the bundled OpenCLI and registers every platform', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencli-adapter-'))
  try {
    const plugin = join(root, 'adapter')
    await cp(resolve('opencli-plugin'), plugin, { recursive: true, filter: path => !/[\\/]node_modules([\\/]|$)/.test(path) })
    const entry = createRequire(import.meta.url).resolve('@jackwener/opencli')
    const opencli = async (...args: string[]) => {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [entry, ...args], {
        env: { ...process.env, OPENCLI_CONFIG_DIR: join(root, 'config') }, windowsHide: true, timeout: 100_000,
      })
      return stdout + stderr
    }
    await opencli('plugin', 'install', pathToFileURL(plugin).href)
    const [listed, ...help] = await Promise.all([opencli('plugin', 'list'),
      ...['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi'].map(site => opencli(`dsh-${site}`, 'detail', '--help'))])
    expect(listed).toContain('dsh-chat-history')
    for (const text of help) expect(text).toContain('conversationId')
  } finally { await removeTemp(root) }
}, 240_000)
