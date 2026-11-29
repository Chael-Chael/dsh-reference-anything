/**
 * The core's `@` menu engine for groups made with `defineReferenceGroup`.
 *
 * One catalog per source, cached with stale-while-revalidate: a complete
 * catalog answers every keystroke in the browser with no round trip; a
 * missing or partial one falls back to a debounced, cancellable search,
 * merged after the local hits.
 */
import type { ReferenceMenuCatalog, ReferenceMenuItem } from '../reference-source.ts'
import { createCatalogCache, type CatalogCache } from './catalog.ts'
import { filterMenuCatalog } from './reference-group.ts'
import { createSearchDebounce, type SearchDebounce } from './source.ts'
import type { ReferenceMenuQuery } from './source-registry.ts'

export interface MenuBackend {
  catalog(source: string, signal: AbortSignal): Promise<ReferenceMenuCatalog>
  search(source: string, query: string, limit: number, signal: AbortSignal): Promise<readonly ReferenceMenuItem[]>
}

export interface MenuQueryEngine extends ReferenceMenuQuery {
  /** Drop cached catalogs, e.g. after the Remote or settings changed. */
  clear(): void
}

export function createMenuQuery(backend: () => MenuBackend | undefined, ttlMs: number, clock?: () => number): MenuQueryEngine {
  const catalogs: CatalogCache<ReferenceMenuItem> = createCatalogCache(ttlMs, clock)
  const searches = new Map<string, SearchDebounce<ReferenceMenuItem>>()
  const debounceFor = (source: string) => {
    let debounce = searches.get(source)
    if (!debounce) { debounce = createSearchDebounce<ReferenceMenuItem>(`group:${source}`); searches.set(source, debounce) }
    return debounce
  }
  return {
    async find(source, query, limit, signal) {
      const current = backend()
      if (!current) return []
      let catalog: ReferenceMenuCatalog | undefined
      try {
        catalog = await catalogs.get(source, signal, loadSignal => current.catalog(source, loadSignal))
      } catch (error) {
        if (signal.aborted) throw error
        catalog = undefined
      }
      const local = catalog ? filterMenuCatalog(catalog.items, query, limit) : []
      if (catalog?.complete) return local
      const remote = await debounceFor(source).run(query, signal, async () => {
        const live = backend()
        return live ? [...await live.search(source, query, limit, signal)] : []
      })
      const seen = new Set(local.map(item => item.id))
      return [...local, ...remote.filter(item => !seen.has(item.id))].slice(0, limit)
    },
    clear: () => catalogs.clear(),
  }
}
