// @vitest-environment jsdom
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client/index.ts'
import type { SettingsSnapshot } from '../src/client/components.tsx'
import { en, zh } from '../src/client/locale.ts'
import { settingsRecordSchema } from '../src/wire.ts'

type Texts = Record<keyof typeof zh, string>
const disposers: unknown[] = []
afterEach(() => { for (const dispose of disposers.splice(0)) if (typeof dispose === 'function') dispose() })

/** The settings section over a Host that deletes `trusted` chats and holds back `kept`. */
async function mount(texts: Texts, trusted: number, kept: number, syncHistoryDays: number | null = null) {
  const settings = settingsRecordSchema.parse({
    opencliPath: 'opencli', profile: '', detailConcurrency: 2, autoSync: false, autoSyncMinutes: 60, historyMode: 'metadata-only', syncHistoryDays,
  })
  let deleted = false
  const ok = <T,>(value: T) => ({ ok: true, value })
  const remote = new Proxy({
    settingsGet: async () => ok(settings), stats: async () => ok([]), agentStats: async () => ok([]), localPlugins: async () => ok([]), sources: async () => ok([]),
    storageStats: async () => ok({ bytes: 0, conversations: 9, remoteMissing: deleted ? kept : trusted + kept, oldAccountConversations: 0 }),
    clearRemoteMissing: async () => { deleted = true; return ok(trusted) },
  } as Record<string, unknown>, { get: (target, name) => target[name as string] ?? (async () => ok({})) })
  let section!: { clearRemoteMissing(): Promise<void>; hooks: { scope: { getSnapshot(): SettingsSnapshot } } }
  const effects: Array<Promise<unknown>> = []
  apply({
    effect: (run: () => unknown) => { effects.push(Promise.resolve(run())) },
    remote: { $mount: async () => () => {}, fileReferences: { list: async () => ok([]) }, sessionReferenceResolver: { candidates: async () => ok([]) } },
    reflect: { get: () => remote }, get: () => ({ registerSource: () => () => {} }), inputTriggers: { sessionOf: () => undefined },
    locale: { register: () => () => {}, bind: () => (key: keyof typeof zh, params: Record<string, unknown> = {}) =>
      Object.entries(params).reduce<string>((text, [name, value]) => text.replace(`{${name}}`, String(value)), texts[key]) },
    sessions: { scope: () => undefined, binding: () => undefined, list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} } },
    slots: { inject: (_name: string, run: () => unknown) => run(),
      register: (entry: { name: string; inject(): typeof section }) => { if (entry.name === 'settings.section') section = entry.inject() } },
  } as unknown as Context)
  disposers.push(...await Promise.all(effects))
  await vi.waitFor(() => { expect(section.hooks.scope.getSnapshot().storage?.remoteMissing).toBe(trusted + kept) })
  await section.clearRemoteMissing()
  return section.hooks.scope.getSnapshot()
}

it('only reports the count when every missing chat was deleted', async () => {
  expect(await mount(en, 2, 0)).toMatchObject({ notice: 'Cleared 2 local conversations.', error: undefined })
})

it.each([['English', en, 'Kept 3 conversations', 'Full resync'], ['Chinese', zh, '保留了 3 条对话', '重新全量同步']] as const)(
  'says what was kept and what to do in %s', async (_name, texts, keptText, action) => {
    const none = await mount(texts, 0, 3)
    expect(none.notice).toBeUndefined()
    expect(none.error).toContain(keptText)
    expect(none.error).toContain(action)
    expect(none.error).not.toContain(texts['manage.missingKeptHistoryDays'])
    const some = await mount(texts, 2, 3)
    expect(some.notice).toContain('2')
    expect(some.error).toBe(none.error)
  })

it('asks for the history limit to be lifted first, since no listing is complete under one', async () => {
  expect((await mount(en, 0, 3, 30)).error).toContain(en['manage.missingKeptHistoryDays'])
})
