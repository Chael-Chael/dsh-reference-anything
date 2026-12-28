import { LocalConversationScanner } from '../../local-conversation-scanner.ts'
import { agentScanProbeDomainSpec, agentScanSnapshotDomainSpec, domainScanSnapshots } from '../../agent-scan-snapshots.ts'
import { assertLocalScope, assertLocalSourceEnabled } from '../../local-reference.ts'
/**
 * Reference source over transcripts other coding agents leave on disk.
 *
 * Claude Code and Codex both write every session to a JSONL file under the home
 * directory. Those files are the record of work the user already did, and until
 * now the only way to bring one into a DSH session was to copy it in by hand.
 * This registers them as referenceable items instead: the `@` menu lists them,
 * and the body is read only when the model asks for it by reference.
 *
 * Reference-only by design. Nothing here writes into DSH's session store —
 * importing a transcript is a different feature with different failure modes,
 * and conflating the two would make every listed transcript a pending mutation.
 *
 * @module dsh-reference-anything/local-agent
 */

import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, relative, resolve, sep } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { ReferenceAnythingError } from '../../errors.ts'
import { compareMatches, scoreTitle } from '../../search.ts'
import type { TitleMatch } from '../../search.ts'
import type {
  ConversationItem,
  ReferenceRef,
  ReferenceSnapshot,
  ReferenceSource,
  ReferenceSummary,
  ReferenceWindow,
} from '../../types.ts'
import { DEFAULT_CONVERT_OPTIONS } from './adapters/shared.ts'
import { cursorExpired, cursorStillValid, decodeAgentCursor, encodeAgentCursor } from './page.ts'
import { inWorkspace } from './path.ts'
import {
  AGENT_ADAPTERS,
  AGENT_KINDS,
  DEFAULT_AGENT_KIND,
  adapterFor,
  expandRoot,
  isAgentKind,
  isQueryKind,
} from './registry.ts'
import { SESSION_SEPARATOR, listTranscripts, probeEnds, readSessionInfo, readSessionTurns, readTurns } from './scan.ts'
import type { ScanRoot, TranscriptDescriptor, TurnPage } from './scan.ts'
import { AgentBookmarkStore, localAgentDomainSpec } from './store.ts'
import type { AgentBookmark } from './store.ts'
import type {
  AgentAdapter,
  AgentKind,
  ConvertOptions,
  ParsedTurn,
  QueryAdapter,
  ToolCallMode,
  TranscriptAdapter as FileAdapter,
  TranscriptSession,
} from './types.ts'
import { isQueryAdapter } from './types.ts'
import { sliceTurns } from '../../window.ts'
import { chatImportReference, chatImportTarget, readChatImport } from '../../chat-import-reader.ts'
import { scanFormat, discoverySchema, agentKind } from '../../chat-import-discovery.ts'
import { LOCAL_REFERENCE_SOURCE } from '../../local-locator.ts'
import { ConversationAvailability, type AvailabilityPass } from '../../conversation-availability.ts'
import { ALL_LOCAL_AGENTS, LOCAL_AGENT_LABEL, type LocalAgent } from '../../wire.ts'
import type {} from '../../index.ts'
import { memorySettings, type SourceSettingsHandle } from '../../settings.ts'
import { mountRemote } from '../../remote-mount.ts'
import { LOCAL_AGENT_TYPERT_MANIFEST } from '../../typert.ts'
import { LocalAgentRemote } from './remote.ts'
import { nameDefaultRoots, type LocalRoot } from './ids.ts'
import { localReferencePlugin } from './reference.ts'
import { localConversationRoots } from '../../local-conversation-reader.ts'
import { LOCAL_AGENT_SETTINGS_ID, defaultLocalAgentSettings, localAgentSettingsFromLegacy, localAgentSettingsSchema, type LocalAgentSettings } from './settings.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'reference-local-agent'

/** The services this source is built on. */
export const inject = ['references', 'storageDomain']

/** Registry id, and the `source` half of every reference this source owns. */
export const LOCAL_AGENT_SOURCE_ID = LOCAL_REFERENCE_SOURCE

/** Transcripts probed per `list()` call, so a cold cache costs a bounded read. */
const BACKFILL_PER_LIST = 24

/** Probes running at once during backfill. */
const BACKFILL_CONCURRENCY = 8

/** Transcripts whose availability is checked at once while listing. */
const AVAILABILITY_BATCH = 32

/** Deployment settings for the local agent source. */
export interface Config {
  /** Agents whose default locations are searched. */
  agents?: AgentKind[]
  /** Extra directories to search, as `~/`-prefixed or absolute paths; `name` appears in reference ids (default `extra-<n>`). */
  extraRoots?: { kind: AgentKind; path: string; name?: string }[]
  /** Whether discovery is limited to transcripts recorded in this workspace. */
  scope?: 'workspace' | 'all'
  /** Transcripts a directory scan will consider. */
  maxTranscripts?: number
  /** Turns one read may return, however many the caller asks for. */
  maxReadTurns?: number
  /** Bytes a read may stream before falling back to a tail-anchored pass. */
  maxScanBytes?: number
  /** Records wanted from the start of a transcript when probing for metadata. */
  headLines?: number
  /** Records wanted from its end, where the newest title lives. */
  tailLines?: number
  /** How far a probe may read chasing those records before giving up. */
  maxProbeBytes?: number
  /** Longest single record that will be materialized; longer ones are skipped. */
  maxLineBytes?: number
  /** How long one directory scan is reused across a typing burst. */
  directoryTtlMs?: number
  /** Whether the model sees the other agent's reasoning. */
  includeThinking?: boolean
  /** How a tool call and its result are projected into a turn. */
  toolCalls?: ToolCallMode
  /** Whether subagent branches are projected alongside the main thread. */
  includeSidechains?: boolean
  /** Whether harness-injected preambles are removed from user turns. */
  stripEnvironmentPreamble?: boolean
  /** Whether the database-backed formats may be read at all. */
  sqlite?: boolean
  /** Message rows one database read may materialize, counted from the end. */
  maxSessionRecords?: number
  /**
   * How conversations are discovered: `scanner` uses the bundled Chat Import
   * scanners for every supported agent; `builtin` uses only this package's own
   * transcript adapters under the configured roots.
   */
  discovery?: 'scanner' | 'builtin'
}

/**
 * Runtime schema for {@link Config}.
 *
 * Roots are `~/`-prefixed strings expanded against the process's own home
 * rather than paths resolved at authoring time, so a profile written on one
 * machine still points somewhere sensible on another — and so an external
 * overlay describing them cannot smuggle in an evaluated expression.
 */
export const Config: z<Config> = z.object({
  // Derived from the registry rather than restated: a format is supported
  // exactly when an adapter reads it, and a list written by hand here would
  // start rejecting kinds the moment one is added.
  agents: z.array(z.union(AGENT_KINDS)).default([...AGENT_KINDS]),
  extraRoots: z.array(z.object({
    kind: z.union(AGENT_KINDS).default(DEFAULT_AGENT_KIND),
    path: z.string().default(''),
    name: z.string().default(''),
  })).default([]),
  scope: z.union(['workspace', 'all'] as const).default('all'),
  maxTranscripts: z.natural().default(200),
  maxReadTurns: z.natural().default(20),
  maxScanBytes: z.natural().default(32 * 1024 * 1024),
  headLines: z.natural().default(40),
  tailLines: z.natural().default(20),
  maxProbeBytes: z.natural().default(2 * 1024 * 1024),
  maxLineBytes: z.natural().default(1024 * 1024),
  directoryTtlMs: z.natural().default(5000),
  includeThinking: z.boolean().default(false),
  toolCalls: z.union(['full', 'elide', 'summarize', 'drop'] as const).default('full'),
  includeSidechains: z.boolean().default(false),
  stripEnvironmentPreamble: z.boolean().default(true),
  // The one switch that keeps `node:sqlite` out of the process entirely.
  // Clearing the three database formats out of `agents` has the same effect,
  // but this states the intent in one place — and it is the setting to reach
  // for on a runtime whose SQLite build is not to be trusted.
  sqlite: z.boolean().default(true),
  maxSessionRecords: z.natural().default(2000),
  discovery: z.union(['scanner', 'builtin'] as const).default('scanner'),
})

/** One directory scan, reused for as long as it is fresh. */
interface DirectoryCache {
  readonly scannedAt: number
  readonly entries: readonly TranscriptDescriptor[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    referenceLocalAgents: LocalAgentService
  }
}

/** Delay after mount before the background warm-up scan, so it does not compete with startup. */
const WARM_DELAY_MS = 1_500

/** Lists and reads other agents' transcripts from the local filesystem. */
export class LocalAgentService extends Service implements ReferenceSource {
  static inject = inject
  static Config = Config
  readonly id = LOCAL_AGENT_SOURCE_ID
  readonly scanner = new LocalConversationScanner()
  readonly conversationAvailability = new ConversationAvailability()
  /**
   * Gated: these are other sessions' conversations, often from other projects.
   * The model may read one only after its user named it.
   */
  readonly requiresGrant = false

  private readonly settings: Required<Config>
  private readonly adapters: ReadonlyMap<AgentKind, AgentAdapter>
  private roots: readonly ScanRoot[]
  private readonly convert: ConvertOptions
  private cache: DirectoryCache | undefined
  private store: AgentBookmarkStore | undefined
  /** The user's own choices for this source, stored by the core registry. */
  readonly preferences: SourceSettingsHandle<LocalAgentSettings>

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'referenceLocalAgents')
    this.settings = { ...defaults(), ...definedOnly(config) }
    const definition = { schema: localAgentSettingsSchema, defaults: defaultLocalAgentSettings(), fromLegacy: localAgentSettingsFromLegacy }
    // `references` is injected; the fallback only serves direct construction.
    this.preferences = ctx.get('references')?.defineSettings(LOCAL_AGENT_SETTINGS_ID, definition)
      ?? memorySettings(localAgentSettingsSchema, definition.defaults)
    this.adapters = new Map(AGENT_ADAPTERS.map(adapter => [adapter.kind, adapter]))
    this.roots = resolveRoots(this.settings, homedir())
    this.convert = {
      ...DEFAULT_CONVERT_OPTIONS,
      includeThinking: this.settings.includeThinking,
      toolCalls: this.settings.toolCalls,
      toolResults: this.settings.toolCalls,
      includeSidechains: this.settings.includeSidechains,
      stripEnvironmentPreamble: this.settings.stripEnvironmentPreamble,
    }
  }

  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(localAgentDomainSpec)
    this.ctx.effect(() => () => domain.close(), 'reference-local-agent.domainClose')
    this.ctx.effect(() => () => this.scanner.dispose(), 'reference-local-agent.scannerClose')
    this.ctx.effect(() => () => this.conversationAvailability.dispose(), 'reference-local-agent.availabilityClose')
    this.store = new AgentBookmarkStore(domain)
    // Not awaited: the source is usable at once, and snapshots attach when the table opens.
    // Without the table the first query after a restart just scans cold.
    this.ctx.effect(() => {
      let closed = false
      let scans: Array<{ close(): Promise<void> }> = []
      const warn = (what: string) => (error: unknown) => {
        if (!closed) this.ctx.logger.warn(`reference local discovery: ${what} unavailable (${error instanceof Error ? error.message : String(error)})`)
        return undefined
      }
      // Probes are optional: without them the snapshots still work and a restart only rescans fully.
      void Promise.all([
        this.ctx.storageDomain.open(agentScanSnapshotDomainSpec),
        this.ctx.storageDomain.open(agentScanProbeDomainSpec).catch(warn('scan probes')),
      ]).then(([domain, probes]) => {
        scans = probes ? [domain, probes] : [domain]
        if (closed) { for (const opened of scans) void opened.close(); return }
        this.scanner.usePersistence(domainScanSnapshots(domain, probes))
      }, warn('scan snapshots'))
      return () => { closed = true; this.scanner.usePersistence(undefined); for (const opened of scans) void opened.close() }
    }, 'reference-local-agent.scanSnapshots')
    this.setAgentDirectories(this.preferences.get().agentDirectories)
    this.ctx.effect(() => this.preferences.subscribe(value => { this.setAgentDirectories(value.agentDirectories) }), 'reference-local-agent.preferences')
    this.ctx.effect(() => this.ctx.references.registerSource(this), 'reference-local-agent.registerSource()')
    this.ctx.effect(() => this.ctx.references.registerPlugin(localReferencePlugin(this.ctx)), 'reference-local-agent.registerPlugin()')
    mountRemote(this.ctx, (scope) => {
      const remote = new LocalAgentRemote(scope)
      // Scan once in the background so the first `@` does not wait for a cold scan.
      scope.effect(() => {
        const controller = new AbortController()
        const timer = setTimeout(() => { void remote.warm(controller.signal) }, WARM_DELAY_MS)
        timer.unref?.()
        return () => { clearTimeout(timer); controller.abort() }
      }, 'reference-local-agent.warm')
      return remote
    }, LOCAL_AGENT_TYPERT_MANIFEST)
  }

  /**
   * @returns whether any configured root is a readable directory.
   */
  async available(): Promise<boolean> {
    return true
  }

  /** Replace UI-managed extra roots while retaining every deployment root. */
  setAgentDirectories(directories: Partial<Record<AgentKind, string>>): void {
    this.roots = resolveRoots({
      ...this.settings,
      extraRoots: [
        ...this.settings.extraRoots,
        ...Object.entries(directories).filter(([kind]) => isAgentKind(kind)).map(([kind, path]) => ({ kind: kind as AgentKind, path })),
      ],
    }, homedir())
    this.cache = undefined
  }

  /**
   * Scan locations of one Agent in id-issuing priority: defaults (the first unnamed),
   * the settings-page directory as `custom`, then deployment `extraRoots`.
   */
  namedRoots(agent: LocalAgent): LocalRoot[] {
    const home = homedir()
    const format = scanFormat(agent)
    const own = localConversationRoots()[format]
    const builtin = isAgentKind(agent) ? (adapterFor(agent)?.defaultRoots(home) ?? []) : []
    const defaults = [...new Set([...(Array.isArray(own) ? own : own ? [own] : []), ...builtin].map(path => resolve(path)))]
    const roots = nameDefaultRoots(defaults)
    const custom = this.preferences.get().agentDirectories[agent]
    const customPath = custom ? expandRoot(custom, home) : undefined
    if (customPath) roots.push({ name: 'custom', path: customPath })
    let index = 0
    for (const extra of this.settings.extraRoots) {
      if (extra.kind !== agent) continue
      index++
      const path = expandRoot(extra.path, home)
      if (path) roots.push({ name: extra.name && /^[a-z0-9][a-z0-9-]{0,63}$/.test(extra.name) && extra.name !== 'custom' ? extra.name : `extra-${index}`, path })
    }
    return roots
  }

  /** Count transcripts recognized by the current roots, grouped by format. */
  async stats(signal?: AbortSignal): Promise<Array<{ kind: AgentKind; conversations: number }>> {
    const counts = new Map<AgentKind, number>(AGENT_KINDS.map(kind => [kind, 0]))
    for (const row of await this.scan(signal)) counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1)
    return AGENT_KINDS.map(kind => ({ kind, conversations: counts.get(kind) ?? 0 }))
  }

  /**
   * List transcripts whose title or opening prompt matches `query`.
   *
   * Matching never touches a transcript's body. Ranking on body text would
   * require reading every candidate on a keystroke, and an excerpt of one would
   * put a conversation the user has not named in front of the model — the same
   * invariant the web-chat source holds.
   * @param query - case-insensitive substring; empty means the most recent.
   * @param limit - maximum items to return.
   * @param signal - cancellation from the caller.
   * @returns matching transcripts, most relevant first, at most `limit`.
   */
  list(query: string, limit: number, signal?: AbortSignal): Promise<ReferenceSummary[]> {
    return this.listIn(query, limit, process.cwd(), signal)
  }

  /**
   * The same discovery, for a caller that knows whose workspace it is asking on.
   *
   * {@link list} has nowhere to learn that from and falls back to the host
   * process's own directory, which is right for a CLI started inside the project
   * and wrong for a Web server serving sessions rooted anywhere on the machine.
   * The `@` menu comes through here instead and passes the session's own cwd, so
   * `scope: 'workspace'` means the user's workspace rather than the server's.
   * @param query - case-insensitive substring; empty means the most recent.
   * @param limit - maximum items to return.
   * @param cwd - the asking session's working directory.
   * @param signal - cancellation from the caller.
   * @returns matching transcripts, most relevant first, at most `limit`.
   */
  listForWorkspace(query: string, limit: number, cwd: string, signal?: AbortSignal): Promise<ReferenceSummary[]> {
    return this.listIn(query, limit, cwd, signal)
  }

  /** Keep deployment roots and workspace policy when another plugin discovers sessions. */
  discoveryPolicy() {
    const enabled = this.enabledAgentKinds()
    return { roots: this.roots.filter(root => enabled.has(root.kind)), scope: this.settings.scope }
  }

  /** Scan locators are read by the bundled parsers or a newer public read API. */
  async referenceForDiscovered(kind: string, path: string, sessionId: string): Promise<string | undefined> {
    if (!ALL_LOCAL_AGENTS.includes(kind as LocalAgent)) return undefined
    return chatImportReference({ format: scanFormat(kind), path, sessionId })
  }

  /** Resolve only a configured transcript, retaining the source session for database imports. */
  async importTarget(id: string): Promise<{ format: string; path: string; sessionIds?: string[] }> {
    const target = chatImportTarget(id)
    if (target) return { format: target.format, path: target.path, sessionIds: [target.sessionId] }
    const { descriptor, sessionId } = await this.locate(id)
    return {
      format: descriptor.kind === 'claude-code' ? 'claude' : descriptor.kind === 'gemini-cli' ? 'gemini' : descriptor.kind,
      path: descriptor.path,
      ...(sessionId === undefined ? {} : { sessionIds: [sessionId] }),
    }
  }

  /** Every listed conversation, or with `sessionId` only the rows of that session. */
  async referenceDirectory(cwd: string, source?: string, signal?: AbortSignal, sessionId?: string) {
    const warnings: string[] = []
    const items = await this.listIn('', Number.MAX_SAFE_INTEGER, cwd, signal, { source, sessionId, warnings })
    return { items, warnings }
  }

  private async listIn(query: string, limit: number, cwd: string, signal?: AbortSignal,
    directory?: { source?: string; sessionId?: string; warnings: string[] }): Promise<ReferenceSummary[]> {
    signal?.throwIfAborted()
    if (this.settings.discovery === 'scanner') {
      const settings = this.preferences.get()
      const found = new Map<string, ReferenceSummary>()
      const failures: string[] = []
      for (const kind of settings.enabledAgents) {
        if (directory?.source && scanFormat(kind) !== directory.source) continue
        const custom = settings.agentDirectories[kind]
        const paths = new Set<string | undefined>([undefined, ...this.roots.filter(root => root.kind === kind).map(root => root.path)])
        if (custom) paths.add(expandRoot(custom, homedir()))
        for (const path of paths) {
          signal?.throwIfAborted()
          let result: ReturnType<typeof discoverySchema.parse>
          try {
            result = discoverySchema.parse(await this.scanner.scanDiscover({ format: scanFormat(kind), query, ...(path ? { path } : {}) }, signal))
          } catch (error) {
            signal?.throwIfAborted()
            failures.push(`${kind}: ${error instanceof Error ? error.message : String(error)}`)
            continue
          }
          failures.push(...result.warnings.map(warning => `${warning.format}: ${warning.error}`))
          const rows = directory?.sessionId === undefined ? result.sessions : result.sessions.filter(row => row.sessionId === directory.sessionId)
          const visible = await this.visibleRows(rows, signal)
          for (const row of visible) {
            if (this.settings.scope === 'workspace' && !inWorkspace(row.cwd ?? '', cwd)) continue
            const id = chatImportReference({ format: row.format, path: row.sourcePath, sessionId: row.sessionId })
            found.set(id, { ref: { source: LOCAL_AGENT_SOURCE_ID, id }, ...(row.cwd ? { cwd: row.cwd } : {}), label: row.title || row.sessionId, origin: row.sourcePath,
              provider: LOCAL_AGENT_LABEL[agentKind(row.format) as LocalAgent], ...(row.lastActiveAt == null ? {} : { updatedAt: row.lastActiveAt }) })
          }
        }
      }
      for (const failure of failures) this.ctx.logger.warn(`reference local discovery: ${failure}`)
      if (directory) directory.warnings.push(...failures)
      else if (!found.size && failures.length) throw new Error(failures.join('; '))
      return [...found.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, limit)
    }

    const enabled = this.enabledAgentKinds()
    const entries = (await this.scan(signal)).filter(entry => enabled.has(entry.kind) && (!directory?.source || scanFormat(entry.kind) === directory.source))
    const known = await this.describe(entries, signal)
    const workspace = this.settings.scope === 'workspace' ? cwd : undefined
    const needle = query.trim()

    const ranked: { summary: ReferenceSummary; match?: TitleMatch; mtimeMs: number }[] = []
    for (const { descriptor, bookmark } of known) {
      // A transcript known to hold no conversation is not offered: picking it
      // could only ever produce an error. Un-probed rows have no bookmark and
      // are still listed — absence of evidence is not emptiness.
      if (bookmark?.empty === true) continue
      if (workspace !== undefined && !inWorkspace(bookmark?.cwd ?? '', workspace)) continue
      const label = labelFor(descriptor, bookmark)
      const match = needle === '' ? undefined : bestMatch(label, bookmark?.firstPrompt ?? '', needle)
      if (needle !== '' && match === undefined) continue
      ranked.push({
        summary: this.summarize(descriptor, bookmark, label),
        ...match === undefined ? {} : { match },
        mtimeMs: descriptor.mtimeMs,
      })
    }

    ranked.sort((left, right) => {
      if (left.match !== undefined && right.match !== undefined) {
        const byMatch = compareMatches(left.match, right.match)
        if (byMatch !== 0) return byMatch
      }
      return right.mtimeMs - left.mtimeMs
    })
    return ranked.slice(0, limit).map(entry => entry.summary)
  }

  /** Rows with a readable body, in order; each check stats the transcript, so a batch runs at once. */
  private async visibleRows<T extends { format: string; sourcePath: string; sessionId: string }>(rows: readonly T[], signal?: AbortSignal): Promise<T[]> {
    const kept: T[] = []
    const pass: AvailabilityPass = new Map()
    for (let offset = 0; offset < rows.length; offset += AVAILABILITY_BATCH) {
      signal?.throwIfAborted()
      const batch = rows.slice(offset, offset + AVAILABILITY_BATCH)
      const visible = await Promise.all(batch.map(row => this.conversationAvailability.visible({ format: row.format, path: row.sourcePath, sessionId: row.sessionId }, pass)))
      kept.push(...batch.filter((_row, index) => visible[index]))
    }
    return kept
  }

  /** Durable discovery policy. Reads stay independent so granted old refs work. */
  private enabledAgentKinds(): ReadonlySet<AgentKind> {
    return new Set(this.preferences.get().enabledAgents.filter(isAgentKind))
  }

  /**
   * Read one window of turns from a transcript.
   * @param ref - a reference this source owns; `ref.id` is `kind:relPath`.
   * @param window - which turns to return.
   * @param signal - cancellation from the caller.
   * @returns the requested turns and their position in the conversation.
   */
  async read(ref: ReferenceRef, window: ReferenceWindow, signal?: AbortSignal): Promise<ReferenceSnapshot> {
    signal?.throwIfAborted()
    const target = chatImportTarget(ref.id)
    if (target) {
      const locator = { source: target.format, path: target.path, sessionId: target.sessionId }
      await assertLocalScope(this.ctx, locator, signal)
      const result = await readChatImport(this.ctx, ref, target, { ...window, limit: Math.min(window.limit, this.settings.maxReadTurns) }, signal)
      await assertLocalScope(this.ctx, locator, signal)
      return result
    }
    const kind = parseReferenceId(ref.id)?.kind
    if (kind) assertLocalSourceEnabled(this.ctx, scanFormat(kind))
    const { adapter, descriptor, sessionId } = await this.locate(ref.id)
    assertLocalSourceEnabled(this.ctx, scanFormat(descriptor.kind))
    const cursor = window.cursor === undefined ? undefined : decodeAgentCursor(window.cursor, ref.id)
    if (cursor !== undefined && !cursorStillValid(cursor, descriptor.size)) throw cursorExpired()

    // A caller may ask for more than this deployment is willing to project;
    // returning fewer is already legal, and `hasOlder` stays honest because it
    // is derived from the limit actually used.
    const limit = Math.max(1, Math.min(window.limit, this.settings.maxReadTurns))
    const bounds = resolveBefore(window, cursor)
    const convert = window.detail === 'summary'
      ? { ...this.convert, toolCalls: 'elide' as const, toolResults: 'drop' as const }
      : this.convert
    const page = isQueryAdapter(adapter)
      ? await this.readSession(adapter, descriptor, sessionId ?? '', limit, bounds.before, convert, signal)
      : await readTurns(
        descriptor.path, descriptor.size, adapter, convert,
        { limit, ...bounds },
        { maxScanBytes: this.settings.maxScanBytes, maxLineBytes: this.settings.maxLineBytes },
        signal,
      )

    if (page.items.length === 0 && descriptor.size > 0 && window.before === undefined && cursor === undefined) {
      throw new ReferenceAnythingError(
        `transcript ${JSON.stringify(ref.id)} holds no conversation; it is an aborted session, still being written, or in a shape this adapter does not understand`,
        'REFERENCE_READ_FAILED',
      )
    }

    // Same split `describe()` makes: a database-backed session is named by the
    // row that was just read, and a file-backed one by its stored bookmark.
    const bookmark = descriptor.session === undefined
      ? this.store?.fresh(descriptor.kind, descriptor.relPath, descriptor.mtimeMs, descriptor.size)
      : sessionBookmark(descriptor, descriptor.session)
    const label = labelFor(descriptor, bookmark)
    const nextCursor = nextCursorFor(ref.id, descriptor.size, page)
    assertLocalSourceEnabled(this.ctx, scanFormat(descriptor.kind))
    return {
      ref,
      label,
      origin: descriptor.path,
      updatedAt: descriptor.mtimeMs,
      provider: this.adapters.get(descriptor.kind)?.displayName ?? descriptor.kind,
      body: {
        kind: 'conversation',
        items: page.items.map(turn => ({ role: turn.role, text: turn.text } satisfies ConversationItem)),
        startIndex: page.startIndex,
        ...page.totalTurns === undefined ? {} : { totalTurns: page.totalTurns },
        hasOlder: page.hasOlder,
        ...nextCursor === undefined ? {} : { nextCursor },
      },
      // Two different losses, both meaning turns nobody here can reach: a
      // compaction the other agent performed, and a file too large to stream.
      partial: page.compacted || page.anchored,
      capturedAt: Date.now(),
    }
  }

  /**
   * Read one window of turns out of a database-backed session.
   *
   * A database is not streamable the way a JSONL file is: there is no byte
   * offset that means "the turn before this one", so the whole conversation is
   * materialized under a record cap and then sliced. That is affordable for the
   * same reason the cap exists — the cap is what bounds the memory, and it
   * counts from the *end*, so the turns nearest the present are the ones kept.
   * @param adapter - the adapter that knows this schema.
   * @param descriptor - the database and session to read.
   * @param sessionId - which conversation inside the database.
   * @param limit - turns to return.
   * @param before - exclusive upper bound in turn indices.
   * @param signal - cancellation from the caller.
   * @returns the same page shape a streamed read produces.
   */
  private async readSession(
    adapter: QueryAdapter,
    descriptor: TranscriptDescriptor,
    sessionId: string,
    limit: number,
    before: number | undefined,
    convert: ConvertOptions,
    signal?: AbortSignal,
  ): Promise<TurnPage> {
    const session = await readSessionTurns(
      descriptor.path, adapter, sessionId, convert, this.settings.maxSessionRecords, signal,
    )
    const slice = sliceTurns(session.items, { limit, ...before === undefined ? {} : { before } })
    // `sliceTurns` speaks the package's wider wire type, which now admits
    // `document` for file referents. A transcript never produces one — these
    // items are the ParsedTurns handed in a line above — so the guard is a
    // narrowing, not a filter with real work to do.
    const items = slice.items.flatMap(item =>
      item.role === 'document' ? [] : [{ role: item.role, text: item.text } satisfies ParsedTurn])
    return {
      items,
      startIndex: slice.startIndex,
      // A capped read never saw the first message, so the count it can offer is
      // of what it materialized — which is not the conversation's length.
      ...session.truncated ? {} : { totalTurns: slice.totalTurns },
      hasOlder: slice.hasOlder || session.truncated,
      compacted: session.compacted,
      // `anchored` means "could not see the beginning", which a capped read
      // could not; it is what makes the snapshot report itself partial.
      anchored: session.truncated && !slice.hasOlder,
    }
  }

  /** Reuse one directory scan across a typing burst. */
  private async scan(signal?: AbortSignal): Promise<readonly TranscriptDescriptor[]> {
    const now = Date.now()
    const cached = this.cache
    if (cached !== undefined && now - cached.scannedAt < this.settings.directoryTtlMs) return cached.entries
    const entries = await listTranscripts(this.roots, this.adapters, this.settings.maxTranscripts, signal)
    this.cache = { scannedAt: now, entries }
    await this.prune(entries)
    return entries
  }

  /**
   * Drop bookmarks whose transcripts are gone, but only after a complete scan.
   *
   * A scan that hit `maxTranscripts` reports the newest files, not all of
   * them. Treating that list as everything on disk would evict the bookmark of
   * every older transcript that is still there, and each would be re-probed
   * the next time it surfaced — turning a cap on listing into a cache that can
   * never warm.
   */
  private async prune(entries: readonly TranscriptDescriptor[]): Promise<void> {
    const store = this.store
    if (store === undefined || entries.length >= this.settings.maxTranscripts) return
    await store.forgetMissing(new Set(entries
      // Session descriptors never had a bookmark written, so they contribute no
      // live keys — and including them would be harmless but misleading.
      .filter(entry => entry.session === undefined)
      .map(entry => AgentBookmarkStore.key(entry.kind, entry.relPath))))
  }

  /**
   * Pair each transcript with what is known about it, probing a bounded few.
   *
   * A transcript with no bookmark yet renders under a fallback label and is
   * picked up by a later call, because probing all of them at once would put an
   * unbounded read behind a keystroke.
   */
  private async describe(
    entries: readonly TranscriptDescriptor[],
    signal?: AbortSignal,
  ): Promise<{ descriptor: TranscriptDescriptor; bookmark: AgentBookmark | undefined }[]> {
    const store = this.store
    const paired = entries.map(descriptor => ({
      descriptor,
      // A database-backed session needs no bookmark and gets none: its `session`
      // row already carries the title, cwd, and times a probe would have to read
      // a file to find. Persisting one would also be unsound — the bookmark's
      // validity test is the *file's* mtime and size, which move whenever any
      // other conversation in the same database does.
      bookmark: descriptor.session === undefined
        ? store?.fresh(descriptor.kind, descriptor.relPath, descriptor.mtimeMs, descriptor.size)
        : sessionBookmark(descriptor, descriptor.session),
    }))
    if (store === undefined) return paired

    const stale = paired.filter(entry => entry.bookmark === undefined).slice(0, BACKFILL_PER_LIST)
    let next = 0
    await Promise.all(Array.from({ length: Math.min(BACKFILL_CONCURRENCY, stale.length) }, async () => {
      while (next < stale.length) {
        const entry = stale[next]
        next += 1
        if (entry === undefined) break
        signal?.throwIfAborted()
        const bookmark = await this.probe(entry.descriptor, signal)
        if (bookmark === undefined) continue
        entry.bookmark = bookmark
        await store.remember(bookmark)
      }
    }))
    return paired
  }

  /** Read a transcript's two ends and fold them into a bookmark. */
  private async probe(
    descriptor: TranscriptDescriptor,
    signal?: AbortSignal,
  ): Promise<AgentBookmark | undefined> {
    const adapter = this.adapters.get(descriptor.kind)
    // A database has no two ends to probe; `describe` pairs those descriptors
    // with a bookmark of their own and never reaches this.
    if (adapter === undefined || isQueryAdapter(adapter)) return undefined
    let ends
    try {
      ends = await probeEnds(descriptor.path, descriptor.size, {
        headLines: this.settings.headLines,
        tailLines: this.settings.tailLines,
        maxProbeBytes: this.settings.maxProbeBytes,
      }, signal)
    } catch {
      // A transcript being rewritten under us is not a reason to fail the menu.
      return undefined
    }
    const head = adapter.head(ends.headLines, ends.tailLines)
    return {
      kind: descriptor.kind,
      relPath: descriptor.relPath,
      mtimeMs: descriptor.mtimeMs,
      size: descriptor.size,
      title: head.title ?? '',
      cwd: head.cwd ?? '',
      firstPrompt: head.firstPrompt ?? '',
      createdAt: head.createdAt ?? 0,
      empty: ends.complete && foldsToNothing(adapter, ends.headLines, this.convert),
      indexedAt: Date.now(),
    }
  }

  private summarize(
    descriptor: TranscriptDescriptor,
    bookmark: AgentBookmark | undefined,
    label: string,
  ): ReferenceSummary {
    return {
      ref: { source: LOCAL_AGENT_SOURCE_ID, id: referenceId(descriptor.kind, descriptor.relPath) },
      label,
      origin: descriptor.path,
      updatedAt: descriptor.mtimeMs,
      provider: this.adapters.get(descriptor.kind)?.displayName ?? descriptor.kind,
      ...bookmark === undefined ? { partial: true } : {},
    }
  }

  /**
   * Resolve a reference id to a transcript inside a configured root.
   *
   * Containment is checked against the resolved real path, so neither a `..`
   * segment nor a symlink out of a root can reach a file the deployment never
   * offered.
   */
  private async locate(id: string): Promise<{
    adapter: AgentAdapter
    descriptor: TranscriptDescriptor
    sessionId?: string
  }> {
    const parsed = parseReferenceId(id)
    const adapter = parsed === undefined ? undefined : this.adapters.get(parsed.kind)
    if (parsed === undefined || adapter === undefined) {
      throw new ReferenceAnythingError(
        `${JSON.stringify(id)} does not name a transcript this source can read`,
        'REFERENCE_NOT_FOUND',
      )
    }
    // Only a database-backed id is split, so a real filename containing `#`
    // keeps its meaning for every format that walks files.
    const split = isQueryAdapter(adapter) ? splitSession(parsed.relPath) : undefined
    const relPath = split?.relPath ?? parsed.relPath
    // One database holds many conversations, so an id naming only the file
    // names nothing readable — as does one whose separator has nothing after it.
    if (isQueryAdapter(adapter) && (split === undefined || split.sessionId === '')) {
      throw new ReferenceAnythingError(
        `${JSON.stringify(id)} names a database but no conversation inside it`,
        'REFERENCE_NOT_FOUND',
      )
    }
    for (const root of this.roots) {
      if (root.kind !== parsed.kind) continue
      const candidate = resolve(root.path, relPath)
      let real: string
      let realRoot: string
      try {
        real = await realpath(candidate)
        realRoot = await realpath(root.path)
      } catch {
        continue
      }
      if (real !== realRoot && !real.startsWith(realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`)) {
        throw new ReferenceAnythingError(
          `transcript ${JSON.stringify(id)} resolves outside its configured root`,
          'REFERENCE_NOT_FOUND',
        )
      }
      const stats = await stat(real).catch(() => undefined)
      if (stats === undefined || !stats.isFile()) continue
      const found = relative(realRoot, real)
      // The row that describes the conversation, which for a database is the
      // only thing that can name it: no bookmark is ever persisted for one.
      const session = split === undefined || !isQueryAdapter(adapter)
        ? undefined
        : await readSessionInfo(real, adapter, split.sessionId)
      return {
        adapter,
        descriptor: {
          kind: parsed.kind,
          path: real,
          // The id is rebuilt from what was resolved, so the descriptor the
          // caller gets round-trips back to the reference it came from.
          relPath: split === undefined ? found : `${found}${SESSION_SEPARATOR}${split.sessionId}`,
          mtimeMs: stats.mtimeMs,
          size: stats.size,
          ...session === undefined ? {} : { session },
        },
        ...split === undefined ? {} : { sessionId: split.sessionId },
      }
    }
    throw new ReferenceAnythingError(
      `no transcript named ${JSON.stringify(id)} exists under the configured roots`,
      'REFERENCE_NOT_FOUND',
    )
  }
}

/**
 * Register the local agent reference source.
 * @param ctx - the mounting context.
 * @param config - validated deployment settings.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const agents = config.agents ?? defaults().agents
  const extraRoots = config.extraRoots ?? []
  if (agents.length === 0 && extraRoots.length === 0) {
    throw new ReferenceAnythingError(
      'reference-local-agent needs at least one entry in "agents" or "extraRoots"; mounting it with neither can never resolve a reference',
      'REFERENCE_INVALID_CONFIG',
    )
  }
  ctx.plugin(LocalAgentService, config)
}

/** Compose the reference id from the two parts that identify a transcript. */
export function referenceId(kind: AgentKind, relPath: string): string {
  return `${kind}:${relPath.split(sep).join('/')}`
}

/**
 * Split a database-backed relative path into the file and the session in it.
 *
 * Only the last separator counts: a database's own filename is far more likely
 * to contain a `#` than a session id is, and taking the last one keeps the id
 * unambiguous either way.
 * @param relPath - the relative path half of a reference id.
 * @returns the database path and session id, or undefined when none was named.
 */
export function splitSession(relPath: string): { relPath: string; sessionId: string } | undefined {
  const at = relPath.lastIndexOf(SESSION_SEPARATOR)
  if (at < 0) return undefined
  return { relPath: relPath.slice(0, at), sessionId: relPath.slice(at + 1) }
}

/**
 * Describe a database-backed session from the row that already describes it.
 *
 * Shaped as an {@link AgentBookmark} so ranking, workspace scoping, and
 * labelling need no second code path — but never written to the store, because
 * its validity test is about a file and this is about one conversation inside
 * one.
 * @param descriptor - the session's descriptor.
 * @param session - the row discovery read.
 * @returns a bookmark that is true for exactly this listing.
 */
function sessionBookmark(descriptor: TranscriptDescriptor, session: TranscriptSession): AgentBookmark {
  return {
    kind: descriptor.kind,
    relPath: descriptor.relPath,
    mtimeMs: descriptor.mtimeMs,
    size: descriptor.size,
    title: session.title,
    cwd: session.cwd,
    // A session row carries no opening prompt, so ranking matches the title
    // alone here rather than reading messages behind a keystroke.
    firstPrompt: '',
    createdAt: session.createdAt,
    empty: false,
    indexedAt: Date.now(),
  }
}

/** Split a reference id back into its parts, or undefined when it is not one. */
export function parseReferenceId(id: string): { kind: AgentKind; relPath: string } | undefined {
  const at = id.indexOf(':')
  if (at <= 0) return undefined
  const kind = id.slice(0, at)
  const relPath = id.slice(at + 1)
  if (!isAgentKind(kind) || relPath === '') return undefined
  return { kind, relPath: relPath.split('/').join(sep) }
}

/** Every configured directory, tagged with the agent that writes into it. */
function resolveRoots(settings: Required<Config>, home: string): ScanRoot[] {
  const roots: ScanRoot[] = []
  const seen = new Set<string>()
  const add = (kind: AgentKind, path: string): void => {
    // With SQLite off, the database formats get no root at all — which is what
    // keeps `node:sqlite` from ever being imported, since nothing below the
    // scan asks for a driver until a matching file has been walked to.
    if (!settings.sqlite && isQueryKind(kind)) return
    const key = `${kind}\0${path}`
    if (seen.has(key)) return
    seen.add(key)
    roots.push({ kind, path })
  }
  for (const kind of settings.agents) {
    const adapter = adapterFor(kind)
    if (adapter === undefined) continue
    for (const path of adapter.defaultRoots(home)) add(kind, path)
  }
  for (const extra of settings.extraRoots) {
    const path = expandRoot(extra.path, home)
    if (path !== undefined) add(extra.kind, path)
  }
  return roots
}

/** Where a read should start, given an explicit bound or a continuation. */
function resolveBefore(
  window: ReferenceWindow,
  cursor: ReturnType<typeof decodeAgentCursor> | undefined,
): { before?: number; beforeOffset?: number } {
  if (cursor?.kind === 'offset') return { beforeOffset: cursor.offset }
  if (cursor?.kind === 'index') return { before: cursor.index }
  return window.before === undefined ? {} : { before: window.before }
}

/** The token that would fetch the page before this one, if there is one. */
function nextCursorFor(
  id: string,
  size: number,
  page: Awaited<ReturnType<typeof readTurns>>,
): string | undefined {
  if (!page.hasOlder) return undefined
  if (page.anchored) {
    return page.startOffset === undefined
      ? undefined
      : encodeAgentCursor(id, { kind: 'offset', size, offset: page.startOffset })
  }
  return encodeAgentCursor(id, { kind: 'index', size, index: page.startIndex })
}

/** The best match across the two fields ranking is allowed to see. */
function bestMatch(label: string, firstPrompt: string, needle: string): TitleMatch | undefined {
  const onLabel = scoreTitle(label, needle)
  const onPrompt = firstPrompt === '' ? undefined : scoreTitle(firstPrompt, needle)
  if (onLabel === undefined) return onPrompt
  if (onPrompt === undefined) return onLabel
  return compareMatches(onLabel, onPrompt) <= 0 ? onLabel : onPrompt
}

/**
 * Name one transcript.
 *
 * Falls back to the filename rather than to nothing: an un-probed transcript
 * still has to be pickable, and it will carry its real title next time.
 */
/**
 * Whether folding every record of a transcript produces no turn at all.
 *
 * Runs the same fold `read()` does, so the answer cannot drift from what a read
 * would actually return — the alternative, inferring emptiness from a missing
 * title, would hide any conversation whose opening prompt sits past the probe's
 * line clip. Only meaningful over a complete set of lines.
 * @param adapter - the format's adapter.
 * @param lines - every record in the transcript.
 * @param options - the same projection settings `read()` uses.
 * @returns whether the transcript is devoid of conversation.
 */
function foldsToNothing(
  adapter: FileAdapter,
  lines: readonly string[],
  options: ConvertOptions,
): boolean {
  const state = adapter.createState()
  for (const line of lines) {
    if (adapter.step(line, state, options).length > 0) return false
  }
  return adapter.flush(state, options).length === 0
}

function labelFor(descriptor: TranscriptDescriptor, bookmark: AgentBookmark | undefined): string {
  // Some file-backed agents expose a title index beside the transcript. It is
  // fresher than a persisted first-prompt bookmark and must win when present.
  const title = descriptor.title?.trim() || bookmark?.title.trim() || ''
  return title === '' ? basename(descriptor.relPath) : title
}

/** The schema's own defaults, as a plain object. */
function defaults(): Required<Config> {
  return Config({}) as Required<Config>
}

/** Drop absent keys so they do not overwrite defaults with undefined. */
function definedOnly(config: Config): Partial<Config> {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined)) as Partial<Config>
}
