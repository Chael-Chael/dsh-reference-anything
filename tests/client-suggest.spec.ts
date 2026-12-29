import { describe, expect, it, vi } from 'vitest'
import { createCandidateRecall, draftKeywords, rankSuggestions, type SuggestionCandidate } from '../src/client/suggest.ts'
import { EVAL_DRAFTS, EVAL_TITLES } from './fixtures/suggest-eval.ts'
import { draftStoreOf, restoreDraftTracking } from '../src/client/draft-tracking.ts'
import { localLocatorId } from '../src/local-locator.ts'
import { agentRowInsert, conversationRowInsert, createConversationSource, createLocalAgentSource } from '../src/client/source.ts'

const NOW = Date.parse('2026-11-15T00:00:00Z')
const DAY = 86_400_000
const row = (key: string, title: string, ageDays = 1): SuggestionCandidate => ({
  key, title, sourceLabel: 'ChatGPT', updatedAt: NOW - ageDays * DAY,
  insert: { source: 'External conversations', ref: key, label: `ChatGPT·${title}`, appearance: 'session', clipboardText: '' },
})

describe('keywords', () => {
  it('keeps meaningful Latin words and CJK bigrams, drops filler', () => {
    const keywords = draftKeywords('帮我把登录重构的方案 apply to the OAuth flow')
    expect(keywords.latin).toEqual(['apply', 'oauth', 'flow'])
    expect(keywords.cjk).toContain('登录')
    expect(keywords.cjk).toContain('重构')
    expect(keywords.cjk).not.toContain('帮我')
    expect(keywords.cjk).not.toContain('的方')
  })

  it('keeps words that hold a common character, short acronyms and words with digits', () => {
    expect(draftKeywords('帮我看下会话上线的问题').cjk).toEqual(expect.arrayContaining(['会话', '上线']))
    expect(draftKeywords('帮我看下会话上线的问题').cjk).not.toContain('问题')
    expect(draftKeywords('ACP 接入 T3 的 UI').latin).toEqual(['acp', 't3', 'ui'])
  })
})

describe('matching', () => {
  it('matches whole words, not substrings', () => {
    expect(rankSuggestions('run the test now', [row('a', 'latest release notes')], { now: NOW })).toEqual([])
  })

  it('waits for more than one term', () => {
    expect(rankSuggestions('claude', [row('a', 'Claude Artifact'), row('b', 'dsh claude docs')], { now: NOW })).toEqual([])
  })

  it('needs two shared terms: one rare word alone is not enough', () => {
    expect(rankSuggestions('codex rollout session', [row('a', 'Codex 应用开源情况')], { now: NOW })).toEqual([])
  })

  it('needs a rare shared term: a word most titles carry is not enough', () => {
    const many = Array.from({ length: 60 }, (_, i) => row(`c${i}`, `claude note ${i}`))
    expect(rankSuggestions('claude 换个思路', many, { now: NOW })).toEqual([])
    expect(rankSuggestions('claude hooks 配置', [...many, row('hook-row', 'Claude Code hooks 配置')], { now: NOW }).map(item => item.key)).toEqual(['hook-row'])
  })

  it('drops a second pill far below the first', () => {
    const ranked = rankSuggestions('ACP 接入 T3 的 UI 怎么做', [row('a', 'ACP 接入 T3 方案'), row('b', 'UI 动画曲线调整')], { now: NOW })
    expect(ranked.map(item => item.key)).toEqual(['a'])
  })
})

describe('labeled drafts (tests/fixtures/suggest-eval.ts)', () => {
  const candidates = Object.entries(EVAL_TITLES).map(([key, title], index) => row(key, title, (index % 20) * 2))
  const results = EVAL_DRAFTS.map(({ draft, expect: want }) => ({ draft, want, got: rankSuggestions(draft, candidates, { now: NOW }).map(item => item.key) }))

  it('shows nothing where nothing fits', () => {
    expect(results.filter(r => !r.want.length && r.got.length).map(r => r.draft)).toEqual([])
  })

  it('puts a labeled conversation first and shows no unlabeled pill', () => {
    const positive = results.filter(r => r.want.length)
    // Known misses: only one word is shared, which the two-term rule declines on purpose.
    expect(positive.filter(r => !r.want.includes(r.got[0]!)).map(r => r.draft)).toEqual(['解释一下 transformer 的注意力机制', 'docker build 很慢怎么加速'])
    expect(positive.flatMap(r => r.got.filter(key => !r.want.includes(key)).map(key => `${r.draft} → ${EVAL_TITLES[key]}`))).toEqual([])
  })
})

describe('ranking', () => {
  it('returns nothing for short drafts or weak matches', () => {
    expect(rankSuggestions('登录', [row('a', '登录重构')], { now: NOW })).toEqual([])
    expect(rankSuggestions('今天天气怎么样', [row('a', '登录重构方案')], { now: NOW })).toEqual([])
  })

  it('orders qualified rows by relevance times recency and keeps two', () => {
    const ranked = rankSuggestions('继续做登录重构方案', [
      row('old', '登录重构方案', 60), row('fresh', '登录重构方案', 1), row('mid', '登录重构', 10), row('none', '周报'),
    ], { now: NOW })
    expect(ranked.map(item => item.key)).toEqual(['fresh', 'mid'])
  })

  it('skips dismissed rows and rows already in the draft', () => {
    const candidates = [row('a', '登录重构方案'), row('b', '登录重构讨论')]
    expect(rankSuggestions('登录重构方案', candidates, { now: NOW, skip: new Set(['a']) }).map(item => item.key)).toEqual(['b'])
    expect(rankSuggestions('看 ChatGPT·登录重构方案 继续登录重构', candidates, { now: NOW }).map(item => item.key)).toEqual(['b'])
  })
})

describe('candidate recall', () => {
  it('answers a round with the sources ready by the timeout and lets the slow one finish into the cache', async () => {
    vi.useFakeTimers()
    try {
      const recall = createCandidateRecall({ ttlMs: 10_000, timeoutMs: 50, now: () => Date.now() })
      const fast = vi.fn(async () => [row('a', 'x')])
      const slow = vi.fn(() => new Promise<SuggestionCandidate[]>(resolve => setTimeout(() => resolve([row('b', 'y')]), 500)) as never)
      const pending = recall.recall('k', [fast, slow], new AbortController().signal)
      await vi.advanceTimersByTimeAsync(60)
      expect((await pending).map(item => item.key)).toEqual(['a'])
      // A second round joins the fetch already running instead of starting another.
      const joined = recall.recall('k', [fast, slow], new AbortController().signal)
      await vi.advanceTimersByTimeAsync(500)
      expect((await joined).map(item => item.key)).toEqual(['a'])
      expect(fast).toHaveBeenCalledTimes(1)
      expect(slow).toHaveBeenCalledTimes(1)
      // Complete now, so it is cached.
      expect((await recall.recall('k', [fast, slow], new AbortController().signal)).map(item => item.key)).toEqual(['a', 'b'])
      expect(slow).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })

  it('answers from stale rows at once and refreshes them behind the scenes', async () => {
    let clock = 0
    const recall = createCandidateRecall({ ttlMs: 1_000, timeoutMs: 50, now: () => clock })
    let title = 'old'
    const fetcher = vi.fn(async () => [row('a', title)])
    await recall.recall('k', [fetcher], new AbortController().signal)
    clock = 5_000
    title = 'new'
    const stale = await recall.recall('k', [fetcher], new AbortController().signal)
    expect(stale.map(item => item.title)).toEqual(['old'])
    expect(fetcher).toHaveBeenCalledTimes(2)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((await recall.recall('k', [fetcher], new AbortController().signal)).map(item => item.title)).toEqual(['new'])
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('prefetch fills the cache once and leaves a fresh cache alone', async () => {
    const recall = createCandidateRecall({ ttlMs: 10_000, now: () => 0 })
    const fetcher = vi.fn(async () => [row('a', 'x')])
    recall.prefetch('k', [fetcher])
    recall.prefetch('k', [fetcher])
    await new Promise(resolve => setTimeout(resolve, 0))
    recall.prefetch('k', [fetcher])
    expect((await recall.recall('k', [fetcher], new AbortController().signal)).map(item => item.key)).toEqual(['a'])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('hands the full rows to onLater once the slow source finishes, but not after an abort', async () => {
    vi.useFakeTimers()
    try {
      const recall = createCandidateRecall({ ttlMs: 10_000, timeoutMs: 50, now: () => Date.now() })
      const fast = async () => [row('a', 'x')]
      const slow = () => new Promise<SuggestionCandidate[]>(resolve => setTimeout(() => resolve([row('b', 'y')]), 500)) as never
      const later = vi.fn()
      const first = recall.recall('k', [fast, slow], new AbortController().signal, later)
      await vi.advanceTimersByTimeAsync(60)
      expect((await first).map(item => item.key)).toEqual(['a'])
      await vi.advanceTimersByTimeAsync(500)
      expect(later).toHaveBeenCalledTimes(1)
      expect(later.mock.calls[0]![0].map((item: SuggestionCandidate) => item.key)).toEqual(['a', 'b'])
      const aborted = createCandidateRecall({ ttlMs: 10_000, timeoutMs: 50, now: () => Date.now() })
      const stale = vi.fn()
      const controller = new AbortController()
      const round = aborted.recall('k', [fast, slow], controller.signal, stale)
      await vi.advanceTimersByTimeAsync(60)
      await round
      controller.abort()
      await vi.advanceTimersByTimeAsync(500)
      expect(stale).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it('keeps fetching when the round that started it is aborted by the next keystroke', async () => {
    vi.useFakeTimers()
    try {
      const recall = createCandidateRecall({ ttlMs: 10_000, timeoutMs: 3_000, now: () => Date.now() })
      const cold = vi.fn(() => new Promise<SuggestionCandidate[]>(resolve => setTimeout(() => resolve([row('a', 'x')]), 1_000)) as never)
      const typing = new AbortController()
      const first = recall.recall('k', [cold], typing.signal)
      typing.abort()
      await expect(first).rejects.toThrow()
      await vi.advanceTimersByTimeAsync(1_000)
      expect((await recall.recall('k', [cold], new AbortController().signal)).map(item => item.key)).toEqual(['a'])
      expect(cold).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })

  it('treats a failing source as empty', async () => {
    const recall = createCandidateRecall()
    const rows = await recall.recall('k', [async () => { throw new Error('down') }, async () => [row('a', 'x')]], new AbortController().signal)
    expect(rows.map(item => item.key)).toEqual(['a'])
  })
})

describe('draft tracking', () => {
  it('mirrors track() calls, still forwards them, and restores on unload', () => {
    const original = vi.fn()
    const controller = { track: original } as never as Parameters<typeof draftStoreOf>[0]
    const store = draftStoreOf(controller)
    expect(draftStoreOf(controller)).toBe(store)
    const listener = vi.fn()
    store.subscribe(listener)
    controller.track('hello', 5, { tier: 'free' } as never, 3)
    expect(store.getSnapshot()).toEqual({ text: 'hello', caret: 5, draftRev: 3 })
    expect(original).toHaveBeenCalledWith('hello', 5, { tier: 'free' }, 3)
    expect(listener).toHaveBeenCalledTimes(1)
    restoreDraftTracking()
    expect(controller.track).toBe(original)
  })
})

describe('pill chips match the @ menu', () => {
  const session = { sessionId: 's' } as never
  it('web-chat rows', async () => {
    const result = { uriId: 'u1', provider: 'chatgpt' as const, title: 'Plan [v2]', url: '', updatedAt: '2026-11-14T00:00:00Z', turnCount: 3, partial: false, syncedAt: '', matchedVia: 'recent' as const }
    const source = createConversationSource(async () => [result])
    const [candidate] = await source.candidates(session, { query: '', signal: new AbortController().signal } as never)
    const outcome = source.onPick({ candidate: candidate!, session } as never) as { insert: unknown }
    expect(conversationRowInsert(result)).toEqual(outcome.insert)
  })

  it('local-agent rows, and none for import-only rows', async () => {
    const agent = { id: localLocatorId({ source: 'codex', path: 'C:/history/a.jsonl', sessionId: 'sample' }), kind: 'codex', label: 'Fix login', provider: 'Codex', updatedAt: NOW }
    const source = createLocalAgentSource(async () => [agent])
    const candidates = await source.candidates(session, { query: '', signal: new AbortController().signal } as never)
    const candidate = candidates.find(item => item.name === 'Fix login')!
    const outcome = source.onPick({ candidate, session } as never) as { insert: unknown }
    expect(agentRowInsert(agent)).toEqual(outcome.insert)
    expect(agentRowInsert({ ...agent, importOnly: true })).toBeUndefined()
  })
})

describe('relativeAge', async () => {
  const { relativeAge } = await import('../src/client/suggestion-bar.tsx')
  it('formats the largest whole unit in the given locale', () => {
    expect(relativeAge(NOW - 2 * DAY, NOW, 'en')).toBe('2 days ago')
    expect(relativeAge(NOW - 2 * DAY, NOW, 'zh')).toBe('前天')
    expect(relativeAge(NOW - 8 * DAY, NOW, 'en')).toBe('last week')
  })
  it('is empty without a time', () => { expect(relativeAge(undefined, NOW, 'en')).toBeUndefined() })
})
