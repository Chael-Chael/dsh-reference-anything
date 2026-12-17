import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ChatProvider, LocalAgent } from '../wire.ts'

/** Which @ menu logo the pill shows. */
export type SuggestionLogo = { readonly provider: ChatProvider } | { readonly agent: LocalAgent }

/** One recent outside conversation the recommender may offer. Only metadata: no body is read. */
export interface SuggestionCandidate {
  /** Stable across fetches; used for dismissal and de-duplication. */
  readonly key: string
  readonly title: string
  /** Provider or agent name shown on the pill. */
  readonly sourceLabel: string
  /** The same logo the `@` menu shows for this row; a generic mark when absent. */
  readonly logo?: SuggestionLogo
  /** Epoch milliseconds. */
  readonly updatedAt?: number
  /** The exact chip the `@` menu would insert for this row. */
  readonly insert: ReferenceInsert
}

export interface RankedSuggestion extends SuggestionCandidate { readonly score: number }

/** Below this many non-space characters the draft says too little to match on. */
export const MIN_DRAFT_CHARS = 4
export const MAX_SUGGESTIONS = 2
/**
 * Shared terms a title needs ("minimum should match"). One shared word, even a
 * rare one ("codex", "设计"), is too thin; a 3-character CJK word gives two
 * bigrams, so it counts on its own.
 */
const MIN_SHARED_TERMS = 2
/**
 * Summed IDF of the shared terms must reach this. A term about a third of the
 * titles carry (a product name like "claude") scores about 1.3, a term one title
 * in fifty carries about 3.5, so matches on common words alone never qualify.
 */
const MIN_IDF = 2.5
/** IDF treats a small catalog as this large, so a short list does not make every term look common. */
const MIN_CORPUS = 50
/** A later pill needs at least this share of the best relevance (before recency), so a one-word side match does not ride along. */
const MIN_SHARE_OF_TOP = 0.5
const DAY = 86_400_000

const LATIN_STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'have', 'what', 'how', 'why', 'please', 'can', 'you', 'are', 'was', 'not', 'but', 'about', 'into', 'just', 'help', 'make', 'want', 'need', 'use', 'let', 'again', 'its', 'it', 'is', 'to', 'of', 'in', 'on', 'an', 'do', 'me', 'my', 'we', 'be', 'or', 'if', 'so', 'up', 'at', 'by', 'as', 'no'])
/** Particles: a bigram that holds one is a seam between words ("的问"), never a word. */
const CJK_PARTICLE = new Set([...'的了吗呢吧啊么着把被很也都就和与及或'])
/** Common characters: a bigram of two of them ("看下", "要做") is filler; with any other character ("会话", "上线") it is kept. */
const CJK_COMMON = new Set([...'是在我你他她它们这那个一不有请帮看下能要会说做给让到上中什怎样还再'])
/** Bigrams made of real words that say nothing about the topic. */
const CJK_STOP = new Set(['问题', '一下', '这个', '那个', '什么', '怎么', '可以', '我们', '你们', '现在', '然后', '还是', '已经', '没有', '如何', '需要', '一个', '帮我', '这篇', '以后', '之前', '哪些', '还有'])
const CJK_RUN = /[㐀-鿿豈-﫿]+/gu

/** Search terms of a text: Latin words (2+ chars with a letter, light plural folding) and CJK bigrams, minus filler. */
export function textTerms(text: string): { latin: string[]; cjk: string[] } {
  const latin = new Set<string>()
  const cjk = new Set<string>()
  for (let word of text.toLocaleLowerCase().match(/[a-z0-9]+/gu) ?? []) {
    if (word.length < 2 || !/[a-z]/u.test(word) || LATIN_STOP.has(word)) continue
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) word = word.slice(0, -1)
    latin.add(word)
  }
  for (const run of text.match(CJK_RUN) ?? []) {
    const chars = [...run]
    for (let i = 0; i + 1 < chars.length; i++) {
      const a = chars[i]!, b = chars[i + 1]!, pair = a + b
      if (CJK_PARTICLE.has(a) || CJK_PARTICLE.has(b) || (CJK_COMMON.has(a) && CJK_COMMON.has(b)) || CJK_STOP.has(pair)) continue
      cjk.add(pair)
    }
  }
  return { latin: [...latin], cjk: [...cjk] }
}

/** Keywords from a draft, capped so a long draft does not match on everything. */
export function draftKeywords(draft: string): { latin: string[]; cjk: string[] } {
  const { latin, cjk } = textTerms(draft)
  return { latin: latin.slice(0, 12), cjk: cjk.slice(0, 24) }
}

/** Title terms, cached per candidate object (the recall cache keeps rows stable across keystrokes). */
const titleTermCache = new WeakMap<SuggestionCandidate, ReadonlySet<string>>()
function titleTerms(candidate: SuggestionCandidate): ReadonlySet<string> {
  let terms = titleTermCache.get(candidate)
  if (!terms) {
    const { latin, cjk } = textTerms(candidate.title)
    titleTermCache.set(candidate, terms = new Set([...latin, ...cjk]))
  }
  return terms
}

/**
 * The few candidates worth a pill. A title qualifies on shared whole terms
 * (not substrings), at least two of them and enough rarity across the
 * candidate titles (IDF); recency only reorders qualified rows. Better none
 * than a wrong one.
 */
export function rankSuggestions(draft: string, candidates: readonly SuggestionCandidate[], options: { now: number; skip?: ReadonlySet<string>; max?: number }): RankedSuggestion[] {
  if (draft.replace(/\s+/gu, '').length < MIN_DRAFT_CHARS) return []
  const keywords = draftKeywords(draft)
  const terms = [...keywords.latin, ...keywords.cjk]
  // One term is not yet a topic ("claude", "测试一下"): wait for the draft to say more.
  if (terms.length < 2) return []
  const seen = new Set<string>()
  const pool: SuggestionCandidate[] = []
  for (const candidate of candidates) {
    if (seen.has(candidate.key)) continue
    seen.add(candidate.key)
    pool.push(candidate)
  }
  const corpus = Math.max(pool.length, MIN_CORPUS)
  const idf = new Map<string, number>()
  for (const term of terms) {
    let df = 0
    for (const candidate of pool) if (titleTerms(candidate).has(term)) df++
    idf.set(term, Math.log(1 + (corpus - df + 0.5) / (df + 0.5)))
  }
  const ranked: (RankedSuggestion & { relevance: number })[] = []
  for (const candidate of pool) {
    if (options.skip?.has(candidate.key)) continue
    // Already in the draft as a chip or pasted mention.
    if (draft.includes(candidate.insert.label) || draft.includes(candidate.insert.ref)) continue
    const title = titleTerms(candidate)
    let shared = 0
    let relevance = 0
    for (const term of terms) if (title.has(term)) { shared++; relevance += idf.get(term)! }
    if (shared < MIN_SHARED_TERMS || relevance < MIN_IDF) continue
    const age = candidate.updatedAt === undefined ? Infinity : (options.now - candidate.updatedAt) / DAY
    const decay = age <= 3 ? 1.5 : age > 30 ? 0.5 : 1
    ranked.push({ ...candidate, score: relevance * decay, relevance })
  }
  ranked.sort((a, b) => b.score - a.score || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  const floor = Math.max(0, ...ranked.map(item => item.relevance)) * MIN_SHARE_OF_TOP
  return ranked.filter(item => item.relevance >= floor).slice(0, options.max ?? MAX_SUGGESTIONS).map(({ relevance: _, ...item }) => item)
}

export type CandidateFetcher = (signal: AbortSignal) => Promise<readonly SuggestionCandidate[]>

/**
 * Recent rows from every live source, fetched in parallel and cached briefly.
 * The fetch runs on its own, not on the caller's signal: typing aborts the
 * caller's round, but the fetch keeps going and fills the cache, so a cold
 * first scan is not restarted on every keystroke. A round waits at most
 * `timeoutMs` and uses whatever sources finished by then; `onLater` then gets
 * every source's rows once the slow ones finish, unless the round was aborted.
 * Stale-while-revalidate: past `ttlMs` the cached rows still answer at once
 * while one background fetch replaces them, so only the very first round waits.
 */
export function createCandidateRecall(options: { ttlMs?: number; timeoutMs?: number; fetchLimitMs?: number; now?: () => number } = {}) {
  const ttl = options.ttlMs ?? 60_000
  const timeout = options.timeoutMs ?? 500
  const fetchLimit = options.fetchLimitMs ?? 20_000
  const now = options.now ?? Date.now
  type Part = { rows: readonly SuggestionCandidate[]; complete: boolean } | undefined
  type Inflight = { key: string; parts: Part[]; done: Promise<void> }
  let cache: { key: string; at: number; rows: readonly SuggestionCandidate[] } | undefined
  let inflight: Inflight | undefined
  const start = (key: string, fetchers: readonly CandidateFetcher[]): Inflight => {
    if (inflight && inflight.key === key) return inflight
    const parts: Part[] = fetchers.map(() => undefined)
    const run = Promise.all(fetchers.map(async (fetcher, index) => { parts[index] = await withTimeout(fetcher, fetchLimit) }))
    const current: Inflight = { key, parts, done: Promise.resolve() }
    current.done = run.then(() => {
      // A failed source (often a cold first scan) is retried next round instead of cached as empty.
      if (parts.every(part => part?.complete)) cache = { key, at: now(), rows: parts.flatMap(part => part?.rows ?? []) }
      if (inflight === current) inflight = undefined
    })
    return inflight = current
  }
  return {
    async recall(key: string, fetchers: readonly CandidateFetcher[], signal: AbortSignal, onLater?: (rows: readonly SuggestionCandidate[]) => void): Promise<readonly SuggestionCandidate[]> {
      signal.throwIfAborted()
      if (cache && cache.key === key) {
        if (now() - cache.at >= ttl) start(key, fetchers)
        return cache.rows
      }
      const { parts, done } = start(key, fetchers)
      let timer: ReturnType<typeof setTimeout> | undefined
      let settled = false
      void done.then(() => { settled = true })
      let onAbort: (() => void) | undefined
      try {
        await Promise.race([
          done,
          new Promise<void>(resolve => { timer = setTimeout(resolve, timeout) }),
          new Promise<void>(resolve => { onAbort = () => resolve(); signal.addEventListener('abort', onAbort, { once: true }) }),
        ])
      } finally {
        clearTimeout(timer)
        if (onAbort) signal.removeEventListener('abort', onAbort)
      }
      signal.throwIfAborted()
      if (!settled && onLater) void done.then(() => { if (!signal.aborted) onLater(parts.flatMap(part => part?.rows ?? [])) })
      return parts.flatMap(part => part?.rows ?? [])
    },
    /** Warm the cache before the first keystroke; a fresh cache is left alone. */
    prefetch(key: string, fetchers: readonly CandidateFetcher[]): void {
      if (cache && cache.key === key && now() - cache.at < ttl) return
      start(key, fetchers)
    },
    clear() { cache = undefined },
  }
}

async function withTimeout(fetcher: CandidateFetcher, timeout: number): Promise<{ rows: readonly SuggestionCandidate[]; complete: boolean }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    return await Promise.race([
      fetcher(controller.signal).then(rows => ({ rows, complete: true })),
      new Promise<{ rows: readonly SuggestionCandidate[]; complete: boolean }>(resolve => controller.signal.addEventListener('abort', () => resolve({ rows: [], complete: false }), { once: true })),
    ])
  } catch { return { rows: [], complete: false } } finally { clearTimeout(timer) }
}
