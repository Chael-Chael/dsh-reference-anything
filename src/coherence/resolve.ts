/**
 * From a cid to the (source, id) it names, for the `reference` tool.
 *
 * Resolution only finds; it never grants. The caller runs the normal grant
 * check (`assertPluginGranted`: world, `@`) on whatever this returns.
 *
 * Order: the session's own ledger, the `@` mentions in its user messages, the
 * session itself, children seen so far, then the members of the world (each
 * source listed, bounded, cached briefly). An 8-character cid matches when
 * exactly one candidate of the stage has that prefix; a 10-character cid
 * matches by its full value.
 *
 * @module dsh-reference-anything/coherence/resolve
 */

import { referenceError, type ReferenceCall, type ReferenceSourcePlugin } from '../reference-source.ts'
import type { ReferenceRef } from '../types.ts'
import { mayContainReference, parseReferenceText } from '../uri.ts'
import { cidOf } from './cid.ts'
import { rebuildLedger, type Ledger } from './ledger.ts'
import { ledgerMessages } from './state.ts'

/** The object a cid names. */
export interface Resolved { readonly source: string; readonly id: string }

/** The least of the runtime resolution needs. */
export interface ResolveRuntime {
  pluginList(): ReferenceSourcePlugin[]
  resolveMention(ref: ReferenceRef): { plugin: ReferenceSourcePlugin; id: string } | undefined
}

/** The least of a session resolution needs. */
export interface ResolveSession {
  readonly id: unknown
  deriveMessages(): readonly unknown[]
  snapshotEvents?(): ReadonlyArray<{ readonly type: string; readonly data?: unknown }>
}

/** What resolution remembers between calls of one tool instance. */
export interface ResolveCaches {
  readonly world: Map<string, { readonly at: number; readonly rows: readonly Resolved[] }>
  /** Children seen in listings, per session. */
  readonly children: Map<string, Resolved[]>
}

export const newResolveCaches = (): ResolveCaches => ({ world: new Map(), children: new Map() })

/** How long a world listing is reused: about one agent step. */
export const WORLD_TTL_MS = 3000
/** Rows asked of each source when the world is listed, and the page size used to get them. */
export const WORLD_LIST_LIMIT = 200
const PAGE = 50
/** Objects whose children are searched for a child cid. */
const CHILD_PARENTS = 20

export interface ResolveOptions {
  readonly ledger?: Ledger
  readonly caches?: ResolveCaches
  readonly now?: () => number
  /** The cid function; tests replace it to make collisions. */
  readonly hash?: typeof cidOf
}

const keyOf = (row: Resolved): string => `${row.source}\0${row.id}`

/** The tool-facing id of the session itself and the object that holds its history. */
export function selfRef(sessionId: string): Resolved { return { source: 'dsh-session', id: `${sessionId}>history` } }

function unique(cid: string, rows: Iterable<Resolved>, hash: typeof cidOf): Resolved[] {
  const found = new Map<string, Resolved>()
  for (const row of rows) if (hash(row.source, row.id, cid.length) === cid) found.set(keyOf(row), row)
  return [...found.values()]
}

function mentionsOf(session: ResolveSession | undefined, runtime: ResolveRuntime): Resolved[] {
  const out: Resolved[] = []
  for (const event of session?.snapshotEvents?.() ?? []) {
    if (event.type !== 'user/message') continue
    const content = (event.data as { content?: ReadonlyArray<{ type: string; text?: string }> } | undefined)?.content ?? []
    for (const block of content) {
      if (block.type !== 'text' || typeof block.text !== 'string' || !mayContainReference(block.text)) continue
      let parsed
      try { parsed = parseReferenceText(block.text) } catch { continue }
      for (const input of parsed.references) {
        const hit = runtime.resolveMention(input.ref)
        if (hit) out.push({ source: hit.plugin.source, id: hit.id })
      }
    }
  }
  return out
}

/** Every row a source lists without a query, up to the bound. Errors (switched off, no account) yield what was got so far. */
async function listAll(plugin: ReferenceSourcePlugin, call: ReferenceCall, id?: string): Promise<Resolved[]> {
  const rows: Resolved[] = []
  if (!plugin.list || !plugin.describe().ops.includes('list')) return rows
  let next: string | undefined
  try {
    while (rows.length < WORLD_LIST_LIMIT) {
      call.signal.throwIfAborted()
      const page = await plugin.list(id, { limit: PAGE, ...(next === undefined ? {} : { next }) }, call)
      for (const item of page.items) rows.push({ source: plugin.source, id: item.id })
      if (page.next === null) break
      next = page.next
    }
  } catch (error) {
    if (call.signal.aborted) throw error
  }
  return rows
}

/** Remember children a listing showed, so their cids resolve later. */
export function rememberChildren(caches: ResolveCaches, sessionId: string, rows: readonly Resolved[]): void {
  const known = caches.children.get(sessionId) ?? []
  const have = new Set(known.map(keyOf))
  for (const row of rows) if (!have.has(keyOf(row))) known.push(row)
  caches.children.set(sessionId, known.slice(-1000))
}

function ambiguous(cid: string, rows: readonly Resolved[]): never {
  const error = referenceError('INVALID_ARGS', `ref ${cid} matches ${rows.length} objects; use the 10-character form shown by list.`, 'relist')
  Object.defineProperty(error, 'next', { value: { op: 'list' }, enumerable: false })
  throw error
}

/**
 * The object a cid names.
 * @throws NOT_FOUND (with a `list` call as its `next`) when nothing the reader can see has it; INVALID_ARGS when it names several.
 */
export async function resolveCid(cid: string, session: ResolveSession | undefined, runtime: ResolveRuntime, call: ReferenceCall, options: ResolveOptions = {}): Promise<Resolved> {
  const hash = options.hash ?? cidOf
  const decide = (rows: readonly Resolved[]): Resolved | undefined => {
    const found = unique(cid, rows, hash)
    if (found.length > 1) ambiguous(cid, found)
    return found[0]
  }
  const sessionId = session ? String(session.id) : undefined
  const ledger = options.ledger ?? (session ? rebuildLedger(ledgerMessages(session)) : undefined)
  const known = ledger ? ledger.sources.map(entry => ({ source: entry.source, id: entry.id })) : []
  const mentioned = mentionsOf(session, runtime)
  const found = decide(known) ?? decide(mentioned) ?? (sessionId && hash('dsh-session', sessionId, cid.length) === cid ? selfRef(sessionId) : undefined)
    ?? (sessionId ? decide(options.caches?.children.get(sessionId) ?? []) : undefined)
  if (found) return found

  // A child of something the reader already holds.
  const plugins = runtime.pluginList()
  const parents = [...known, ...mentioned].slice(0, CHILD_PARENTS)
  for (const parent of parents) {
    const plugin = plugins.find(row => row.source === parent.source)
    if (!plugin) continue
    const children = await listAll(plugin, call, parent.id)
    if (sessionId && options.caches && children.length) rememberChildren(options.caches, sessionId, children)
    const hit = decide(children)
    if (hit) return hit
  }

  // The world: what each source lists.
  const now = (options.now ?? Date.now)()
  const cached = sessionId ? options.caches?.world.get(sessionId) : undefined
  let members: readonly Resolved[]
  if (cached && now - cached.at < WORLD_TTL_MS) members = cached.rows
  else {
    members = (await Promise.all(plugins.map(plugin => listAll(plugin, call)))).flat()
    if (sessionId && options.caches) options.caches.world.set(sessionId, { at: now, rows: members })
  }
  const hit = decide(members)
  if (hit) return hit
  const error = referenceError('NOT_FOUND', `No conversation has the id ${cid}. List to find ids.`, 'relist')
  Object.defineProperty(error, 'next', { value: { op: 'list' }, enumerable: false })
  throw error
}
