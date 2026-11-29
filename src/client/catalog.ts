/**
 * Per-key metadata catalogs for `@` groups: load a source's list once, answer
 * every keystroke from memory, and refresh behind the scenes.
 *
 * - fresh (younger than `ttlMs`): returned as is;
 * - stale: returned at once while one background load replaces it;
 * - absent: the caller waits for the load (the only time a keystroke waits).
 *
 * A caller's signal only stops its own wait; the shared load keeps going so
 * the next keystroke can use it. A failed load is not remembered.
 */
import { compareMatches, parseProviderQuery, scoreTitle, type TitleMatch } from '../search.ts'

export interface Catalog<T> {
  readonly items: readonly T[]
  /** True when `items` is the whole list, so filtering it locally is the full answer. */
  readonly complete: boolean
}

export interface CatalogCache<T> {
  get(key: string, signal: AbortSignal, load: (signal: AbortSignal) => Promise<Catalog<T>>): Promise<Catalog<T>>
  /** Drop every catalog, e.g. after settings or the Remote changed. */
  clear(): void
}

interface Entry<T> { value?: Catalog<T>; at: number; pending?: Promise<Catalog<T>>; controller?: AbortController }

/** Keys kept at once; sessions beyond this reload on their next query. */
const MAX_KEYS = 16

export function createCatalogCache<T>(ttlMs: number, clock: () => number = Date.now): CatalogCache<T> {
  const entries = new Map<string, Entry<T>>()
  let epoch = 0
  const refresh = (key: string, entry: Entry<T>, load: (signal: AbortSignal) => Promise<Catalog<T>>): Promise<Catalog<T>> => {
    if (entry.pending) return entry.pending
    const controller = new AbortController()
    const started = epoch
    entry.controller = controller
    const pending = load(controller.signal).then((value) => {
      if (started === epoch && entries.get(key) === entry) { entry.value = value; entry.at = clock() }
      return value
    }).finally(() => { if (entry.pending === pending) { entry.pending = undefined; entry.controller = undefined } })
    entry.pending = pending
    return pending
  }
  return {
    async get(key, signal, load) {
      signal.throwIfAborted()
      let entry = entries.get(key)
      if (entry === undefined) {
        if (entries.size >= MAX_KEYS) entries.delete(entries.keys().next().value!)
        entry = { at: 0 }
        entries.set(key, entry)
      }
      if (entry.value !== undefined) {
        if (clock() - entry.at >= ttlMs) refresh(key, entry, load).catch(() => { /* Keep the stale catalog. */ })
        return entry.value
      }
      const pending = refresh(key, entry, load)
      return new Promise<Catalog<T>>((resolve, reject) => {
        const abort = (): void => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
      })
    },
    clear() {
      epoch++
      for (const entry of entries.values()) entry.controller?.abort()
      entries.clear()
    },
  }
}

/**
 * The local answer the Host's agent search would give: substring over the
 * catalog's `match` text, optional kind, newest-first order kept. Warning rows
 * always pass. Mirrors `searchAgents` in `sources/local-agent/remote.ts`.
 */
export function filterAgentCatalog<R extends { kind: string; label: string; match?: string; warning?: string }>(
  items: readonly R[], query: string, kind?: string,
): R[] {
  const needle = query.trim().toLowerCase()
  return items.filter(row => row.warning !== undefined
    || ((kind === undefined || row.kind === kind) && (!needle || (row.match ?? row.label.toLowerCase()).includes(needle))))
}

/** Shortest query the Host scans bodies for (`CONTENT_MIN_QUERY` in `store/store.ts`). */
const CONTENT_MIN_QUERY = 2

/**
 * Title matches of a complete conversation catalog, in the Host search's
 * order (match band, then the catalog's newest-first order).
 * `needsContent` says the Host would also scan bodies for this query, so the
 * caller must ask it instead of trusting the local rows.
 */
export function filterConversationCatalog<R extends { provider: string; title: string; matchedVia: string }>(
  items: readonly R[], query: string, provider: string | undefined, limit: number, contentBelow: number,
): { rows: R[]; needsContent: boolean } {
  const parsed = parseProviderQuery(query)
  const scoped = provider ?? parsed.provider
  const candidates = scoped === undefined ? items : items.filter(row => row.provider === scoped)
  const needle = parsed.query.trim()
  if (needle === '') return { rows: candidates.slice(0, limit), needsContent: false }
  const titled: Array<{ row: R; match: TitleMatch; index: number }> = []
  candidates.forEach((row, index) => {
    const match = scoreTitle(row.title, needle)
    if (match) titled.push({ row, match, index })
  })
  const rows = titled.sort((a, b) => compareMatches(a.match, b.match) || a.index - b.index)
    .slice(0, limit).map(hit => ({ ...hit.row, matchedVia: 'title' }))
  return { rows, needsContent: rows.length < Math.min(limit, contentBelow) && needle.length >= CONTENT_MIN_QUERY }
}

/**
 * Cache key of a session's local-agent catalog: its working directory, which
 * is all the Host scopes the catalog by, or the session itself while the
 * session list does not know it yet.
 */
export function agentCatalogKey(sessions: { list: { getSnapshot(): { byId: Readonly<Record<string, { cwd?: string } | undefined>> } } } | undefined, sessionId: string): string {
  const cwd = sessions?.list.getSnapshot().byId[sessionId]?.cwd
  return cwd ? `cwd:${cwd.replaceAll('\\', '/').replace(/\/+$/u, '')}` : `session:${sessionId}`
}
