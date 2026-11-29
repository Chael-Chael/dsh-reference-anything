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
/** A Latin word hit is worth this; one CJK bigram hit is worth 1. A title needs at least this much to qualify. */
const LATIN_HIT = 2
const THRESHOLD = 2
const DAY = 86_400_000

const LATIN_STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'have', 'what', 'how', 'why', 'please', 'can', 'you', 'are', 'was', 'not', 'but', 'about', 'into', 'just', 'help', 'make', 'want', 'need', 'use', 'let'])
const CJK_FUNCTION = new Set([...'的了是在我你他她它们这那个一不有和就也都把被吗呢吧啊请帮看下能要会说做给让到上中么什怎样还再很'])
const CJK = /[㐀-鿿豈-﫿]/u

/** Keywords from a draft: Latin words of 3+ letters and CJK bigrams, minus filler. */
export function draftKeywords(draft: string): { latin: string[]; cjk: string[] } {
  const latin = new Set<string>()
  const cjk = new Set<string>()
  for (const word of draft.toLocaleLowerCase().match(/[a-z][a-z0-9_-]{2,}/gu) ?? []) if (!LATIN_STOP.has(word)) latin.add(word)
  for (const run of draft.match(/[㐀-鿿豈-﫿]+/gu) ?? []) {
    const chars = [...run]
    for (let i = 0; i + 1 < chars.length; i++) {
      if (CJK_FUNCTION.has(chars[i]!) || CJK_FUNCTION.has(chars[i + 1]!)) continue
      cjk.add(chars[i]! + chars[i + 1]!)
    }
  }
  return { latin: [...latin].slice(0, 12), cjk: [...cjk].slice(0, 24) }
}

/** Title relevance before recency: 2 per Latin word found, 1 per CJK bigram found. */
export function titleScore(title: string, keywords: { latin: readonly string[]; cjk: readonly string[] }): number {
  const text = title.toLocaleLowerCase()
  let score = 0
  for (const word of keywords.latin) if (text.includes(word)) score += LATIN_HIT
  if (CJK.test(text)) for (const pair of keywords.cjk) if (text.includes(pair)) score += 1
  return score
}

/**
 * The few candidates worth a pill. Relevance must clear the threshold on its
 * own; recency only reorders qualified rows. Better none than a wrong one.
 */
export function rankSuggestions(draft: string, candidates: readonly SuggestionCandidate[], options: { now: number; skip?: ReadonlySet<string>; max?: number }): RankedSuggestion[] {
  if (draft.replace(/\s+/gu, '').length < MIN_DRAFT_CHARS) return []
  const keywords = draftKeywords(draft)
  if (!keywords.latin.length && !keywords.cjk.length) return []
  const seen = new Set<string>()
  const ranked: RankedSuggestion[] = []
  for (const candidate of candidates) {
    if (seen.has(candidate.key) || options.skip?.has(candidate.key)) continue
    seen.add(candidate.key)
    // Already in the draft as a chip or pasted mention.
    if (draft.includes(candidate.insert.label) || draft.includes(candidate.insert.ref)) continue
    const relevance = titleScore(candidate.title, keywords)
    if (relevance < THRESHOLD) continue
    const age = candidate.updatedAt === undefined ? Infinity : (options.now - candidate.updatedAt) / DAY
    const decay = age <= 3 ? 1.5 : age > 30 ? 0.5 : 1
    ranked.push({ ...candidate, score: relevance * decay })
  }
  return ranked
    .sort((a, b) => b.score - a.score || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, options.max ?? MAX_SUGGESTIONS)
}

export type CandidateFetcher = (signal: AbortSignal) => Promise<readonly SuggestionCandidate[]>

/**
 * Recent rows from every live source, fetched in parallel and cached briefly.
 * The fetch runs on its own, not on the caller's signal: typing aborts the
 * caller's round, but the fetch keeps going and fills the cache, so a cold
 * first scan is not restarted on every keystroke. A round waits at most
 * `timeoutMs` and uses whatever sources finished by then; `onLater` then gets
 * every source's rows once the slow ones finish, unless the round was aborted.
 */
export function createCandidateRecall(options: { ttlMs?: number; timeoutMs?: number; fetchLimitMs?: number; now?: () => number } = {}) {
  const ttl = options.ttlMs ?? 60_000
  const timeout = options.timeoutMs ?? 500
  const fetchLimit = options.fetchLimitMs ?? 20_000
  const now = options.now ?? Date.now
  type Part = { rows: readonly SuggestionCandidate[]; complete: boolean } | undefined
  let cache: { key: string; at: number; rows: readonly SuggestionCandidate[] } | undefined
  let inflight: { key: string; parts: Part[]; done: Promise<void> } | undefined
  return {
    async recall(key: string, fetchers: readonly CandidateFetcher[], signal: AbortSignal, onLater?: (rows: readonly SuggestionCandidate[]) => void): Promise<readonly SuggestionCandidate[]> {
      signal.throwIfAborted()
      if (cache && cache.key === key && now() - cache.at < ttl) return cache.rows
      if (!inflight || inflight.key !== key) {
        const parts: Part[] = fetchers.map(() => undefined)
        const run = Promise.all(fetchers.map(async (fetcher, index) => { parts[index] = await withTimeout(fetcher, fetchLimit) }))
        const current: { key: string; parts: Part[]; done: Promise<void> } = { key, parts, done: Promise.resolve() }
        current.done = run.then(() => {
          // A failed source (often a cold first scan) is retried next round instead of cached as empty.
          if (parts.every(part => part?.complete)) cache = { key, at: now(), rows: parts.flatMap(part => part?.rows ?? []) }
          if (inflight === current) inflight = undefined
        })
        inflight = current
      }
      const { parts, done } = inflight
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
