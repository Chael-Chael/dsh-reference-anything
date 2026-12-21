/**
 * Reference source over the DSH sessions of this profile, read-only.
 *
 * The log of another DSH session is the one place where a session's own
 * metadata survives: what it was shown by its references, what it cited and
 * which source each answer drew on. This source exposes that, so a session
 * that reads another can follow the chain back to the original source (see
 * `coherence/provenance.ts`).
 *
 * - **Where sessions come from.** The host's `sessionQuery` service, which
 *   reads whatever persistence backend the profile configured. No path is
 *   assumed. The official `dsh-session:` references are untouched; this source
 *   is its own plugin, `dsh-session`, addressed through the usual `dsh-ref:`
 *   mention or by `reference({source: 'dsh-session', id})`. It has no `@`
 *   menu group of its own.
 * - **Records.** A person's prompt is a `user` record with `human: true`
 *   (the message's own `source.kind` is `user`). Content a reference tool or
 *   the plugin injected is a `user` record with `human: false` carrying the
 *   objects it embeds. Assistant text is an `assistant` record; compaction
 *   checkpoints are `summary`. Tool results go to a `tools` child. Runtime
 *   context, skill catalogs and system messages are not records.
 * - **Access.** Reading needs the user's `@` of that session like any other
 *   source, the source's own switch is rechecked on every call, and a record
 *   that embeds another source's verbatim content shows
 *   `此处引用了你无权读取的来源` unless the reader may read that source too.
 * - **Own log.** A session may read its own log without an `@`, and only its
 *   own (`ungated` compares the asking session with the object). After a
 *   compaction, the records the compaction replaced are the object's `history`
 *   child (`<session>>history`), read from the whole log (`readSession`), so a
 *   compacted session can read back what it no longer holds. The same rule for
 *   records that embed other sources applies, with the reader's current grants.
 * - **Change detection.** A session live in this process announces every
 *   event on `session/event`; the number of events seen is the probe. A
 *   session that is not live here has no cheap probe and is reloaded.
 *
 * @module dsh-reference-anything/dsh-session
 */

import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { provenanceOf, relayView, itemProvenance, type Embedding } from '../../coherence/provenance.ts'
import type { LedgerMessage } from '../../coherence/ledger.ts'
import { defineReferenceSource, referenceError, type ReferenceDoc, type ReferenceDocChild, type ReferenceDocItem } from '../../reference-source.ts'
import type {} from '../../index.ts'

export const name = 'reference-dsh-session'
export const inject = ['references']

/** Routing key and settings id; permanent once used. */
export const SOURCE_ID = 'dsh-session'

const settingsSchema = z.object({ enabled: z.boolean().default(true) })

/** Rows a source-wide listing shows at most. */
const LIST_LIMIT = 200
/** Sessions whose event counters are kept. */
const COUNTER_LIMIT = 512

/** The part of the host's `sessionQuery` service this source uses. */
interface SessionQueryLike {
  listSessions(signal?: AbortSignal): Promise<Array<{ header: { id: unknown; createdAt?: number } }>>
  readTitleSnapshots(ids: readonly never[], signal?: AbortSignal): Promise<unknown[]>
  readSurface(id: never): Promise<{ events: readonly unknown[] }>
  /** The whole log, shadowed events included. Optional: older hosts may not have it. */
  readSession?(id: never): Promise<{ events: readonly unknown[] }>
}
interface SurfaceMessage { readonly role?: string; readonly source?: unknown; readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }> }
interface SurfaceEvent { readonly type: string; readonly seq?: number; readonly data?: unknown }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const textOf = (message: SurfaceMessage): string => (message.content ?? []).flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n')

/** A compaction checkpoint, by the message's own `source`. */
function isCheckpoint(source: unknown): boolean {
  return isObject(source) && (source.kind === 'compact-checkpoint' || source.kind === 'plugin:compact' || (source.kind === 'plugin' && source.plugin === 'compact'))
}

/** One surface event as the model-message the session's own replay would give, joined with its tool-result `meta`. */
function messageOf(event: SurfaceEvent): (LedgerMessage & { readonly kind: 'user' | 'assistant' | 'tool'; readonly body: SurfaceMessage }) | undefined {
  const data = event.data
  if (!isObject(data)) return undefined
  if (event.type === 'user/message') return { kind: 'user', role: 'user', source: data.source, content: data.content as never, body: data as never }
  if (event.type === 'assistant/message' && isObject(data.message)) return { kind: 'assistant', role: 'assistant', content: data.message.content as never, body: data.message as never }
  if (event.type === 'tool/result' && isObject(data.message)) return { kind: 'tool', role: 'tool', meta: data.meta, content: data.message.content as never, body: data.message as never }
  return undefined
}

/** The records of a session's current surface, with where each came from. Exported for tests. */
export function sessionDoc(title: string, events: readonly SurfaceEvent[]): { main: ReferenceDocItem[]; tools: ReferenceDocItem[] } {
  const kept = events.flatMap(event => { const message = messageOf(event); return message ? [message] : [] })
  const embedding: Embedding[] = provenanceOf(kept)
  const main: ReferenceDocItem[] = [], tools: ReferenceDocItem[] = []
  kept.forEach((message, index) => {
    const provenance = itemProvenance(embedding[index]!)
    const withProvenance = provenance ? { provenance } : {}
    if (message.kind === 'tool') {
      const text = textOf(message.body)
      if (text) tools.push({ text, ...withProvenance })
      return
    }
    const text = textOf(message.body)
    if (!text) return
    if (message.kind === 'assistant') { main.push({ role: 'assistant', text, ...withProvenance }); return }
    if (isCheckpoint(message.source)) { main.push({ role: 'summary', text }); return }
    const kind = isObject(message.source) ? message.source.kind : undefined
    // A person's prompt; the plugin's own injected blocks (recall, pushes) are not a person's but carry what they embed.
    if (kind === 'user') main.push({ role: 'user', text, human: true })
    else if (kind === 'reference-anything') main.push({ role: 'user', text, human: false, ...withProvenance })
    // Anything else a runtime injected (environment, skill catalog, reminders) is not conversation.
  })
  void title
  return { main, tools }
}

/** Child key of the records a compaction replaced. */
export const HISTORY_KEY = 'history'

/** The records of the whole log that the current surface no longer holds, in log order. */
async function compactedHistory(engine: SessionQueryLike, id: string, surface: readonly SurfaceEvent[], signal: AbortSignal): Promise<ReferenceDocItem[]> {
  let raw
  try { raw = await engine.readSession!(id as never) } catch { signal.throwIfAborted(); return [] }
  const current = new Set(surface.map(event => event.seq))
  return sessionDoc(id, (raw.events as unknown as SurfaceEvent[]).filter(event => !current.has(event.seq))).main
}

export function apply(ctx: Context): void {
  const settings = ctx.references.defineSettings(SOURCE_ID, { schema: settingsSchema, defaults: { enabled: true } })
  const query = () => {
    if (!settings.get().enabled) throw referenceError('SOURCE_DISABLED', 'DSH sessions are switched off in settings.')
    const found = ctx.get('sessionQuery') as unknown as SessionQueryLike | undefined
    if (!found) throw referenceError('SOURCE_UNAVAILABLE', 'This host has no session query service.')
    return found
  }

  // Events seen per live session: the cheap change token. Bounded; the oldest counters go first.
  const counters = new Map<string, number>()
  ctx.on('session/event', (session: { id: unknown }) => {
    const id = String(session.id)
    const next = (counters.get(id) ?? 0) + 1
    counters.delete(id); counters.set(id, next)
    while (counters.size > COUNTER_LIMIT) counters.delete(counters.keys().next().value!)
  })
  const live = (id: string): boolean => {
    try { return !!(ctx.get('sessions') as { get(id: string): unknown } | undefined)?.get(id) } catch { return false }
  }

  ctx.effect(() => ctx.references.registerPlugin(defineReferenceSource({
    source: SOURCE_ID,
    usage: 'Sessions of this DSH profile, read-only. Ids are session ids. user records are a person\'s prompts; a user record that shows other sources\' content is hidden when you may not read those sources.',
    async check() { query() },
    // A session may read its own log (the part a compaction replaced included), and only its own: no `@` needed.
    async ungated(id, call) { return call.sessionId !== undefined && id === call.sessionId },
    async cwdOf(id, call) {
      const records = await query().listSessions(call.signal)
      const cwd = (records.find(record => String(record.header.id) === id)?.header as { cwd?: unknown } | undefined)?.cwd
      return typeof cwd === 'string' && cwd ? cwd : undefined
    },
    async probe(id) {
      query()
      return counters.has(id) || live(id) ? `live:${counters.get(id) ?? 0}` : undefined
    },
    async list(text, _args, call) {
      const records = await query().listSessions(call.signal)
      const shown = records.filter(record => record.header.id !== undefined).slice(0, LIST_LIMIT)
      const titles = await query().readTitleSnapshots(shown.map(record => record.header.id as never), call.signal).catch(() => [])
      const rows = shown.map((record, index) => {
        const found = titles[index] as { status?: string; value?: { title?: { title?: string } } } | undefined
        const title = found?.status === 'fulfilled' && typeof found.value?.title?.title === 'string' ? found.value.title.title : String(record.header.id)
        return { id: String(record.header.id), title, updatedAt: record.header.createdAt }
      })
      const needle = text.toLocaleLowerCase()
      return { items: rows.filter(row => !needle || row.title.toLocaleLowerCase().includes(needle) || row.id.toLocaleLowerCase().includes(needle)) }
    },
    async load(id, signal, call): Promise<ReferenceDoc> {
      const engine = query()
      signal.throwIfAborted()
      let surface
      try { surface = await engine.readSurface(id as never) } catch (error) {
        signal.throwIfAborted()
        throw referenceError('NOT_FOUND', `No DSH session ${JSON.stringify(id)} could be read: ${(error as Error).message}`, 'relist')
      }
      const { main, tools } = sessionDoc(id, surface.events as unknown as SurfaceEvent[])
      // A record that embeds sources the reader may not read is not shown to it.
      const content = await relayView(main, call?.mayRead)
      const children: ReferenceDocChild[] = tools.length
        ? [{ key: 'tools', title: `Tool results (${tools.length})`, kind: 'text', toolOutput: true, content: await relayView(tools, call?.mayRead) }] : []
      // A compacted session keeps what it replaced in its log: readable as the `history` child.
      if (engine.readSession && main.some(record => record.role === 'summary')) {
        const past = await compactedHistory(engine, id, surface.events as unknown as SurfaceEvent[], signal)
        if (past.length) children.push({ key: HISTORY_KEY, title: `Compacted history (${past.length})`, kind: 'text', content: await relayView(past, call?.mayRead) })
      }
      return { title: id, content, children }
    },
  })), 'reference-dsh-session.source()')
}
