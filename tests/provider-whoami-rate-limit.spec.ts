import { afterAll, expect, it, vi } from 'vitest'
// @ts-expect-error -- plain JS adapter module, shipped to OpenCLI rather than compiled here.
import { whoamiScript as chatgptWhoamiScript } from '../opencli-plugin/chatgpt.js'
// @ts-expect-error -- plain JS adapter module, shipped to OpenCLI rather than compiled here.
import { whoamiScript as deepseekWhoamiScript } from '../opencli-plugin/deepseek.js'
// @ts-expect-error -- plain JS adapter module, shipped to OpenCLI rather than compiled here.
import { whoamiScript as grokWhoamiScript } from '../opencli-plugin/grok.js'
// @ts-expect-error -- plain JS adapter module, shipped to OpenCLI rather than compiled here.
import { whoamiScript as kimiWhoamiScript } from '../opencli-plugin/kimi.js'

const registeredSites = ['dsh-chatgpt', 'dsh-deepseek', 'dsh-grok', 'dsh-kimi']

function compileWhoami(script: string, fetch: typeof globalThis.fetch) {
  const localStorage = { getItem: vi.fn(() => '') }
  return Function('fetch', 'localStorage', `return (${script})`)(fetch, localStorage) as () => Promise<string>
}

afterAll(() => {
  const registry = (globalThis as typeof globalThis & {
    __opencli_registry__?: Map<string, unknown>
  }).__opencli_registry__
  for (const site of registeredSites) {
    for (const command of ['whoami', 'sync-index', 'history-all', 'detail', 'attachment']) {
      registry?.delete(`${site}/${command}`)
    }
  }
})

it.each([
  ['ChatGPT', chatgptWhoamiScript], ['DeepSeek', deepseekWhoamiScript], ['Grok', grokWhoamiScript], ['Kimi', kimiWhoamiScript],
])('returns RATE_LIMIT without a fallback probe when %s answers the identity probe with 429', async (_name, script) => {
  const fetch = vi.fn(async () => new Response(null, { status: 429 }))
  expect(JSON.parse(await compileWhoami(script, fetch as typeof globalThis.fetch)())).toEqual({ ok: false, code: 'RATE_LIMIT' })
  expect(fetch).toHaveBeenCalledOnce()
})
