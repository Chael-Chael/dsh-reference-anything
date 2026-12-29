import { LocalConversationScanner } from '../../local-conversation-scanner.ts'
import { agentScanProbeDomainSpec, agentScanSnapshotDomainSpec, domainScanSnapshots } from '../../agent-scan-snapshots.ts'
import { assertLocalScope, assertLocalSourceEnabled } from '../../local-reference.ts'
/**
 * Reference source over transcripts other coding agents leave on disk.
 *
 * The bundled Chat Import scanner finds the conversations and its parsers read
 * them; this service adds the user's switches, the configured locations and
 * the reference ids. A body is read only when the model asks for it.
 *
 * Reference-only by design. Nothing here writes into DSH's session store —
 * importing a transcript is a different feature with different failure modes,
 * and conflating the two would make every listed transcript a pending mutation.
 *
 * @module dsh-reference-anything/local-agent
 */

import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { ReferenceAnythingError } from '../../errors.ts'
import type {
  ReferenceRef,
  ReferenceSnapshot,
  ReferenceSource,
  ReferenceSummary,
  ReferenceWindow,
} from '../../types.ts'
import { inWorkspace } from './path.ts'
import { AGENT_KINDS, DEFAULT_AGENT_KIND, defaultAgentRoots, expandRoot, isAgentKind, isQueryKind } from './registry.ts'
import type { AgentKind, ScanRoot } from './registry.ts'
import { chatImportReference, chatImportTarget, readChatImport, type ChatImportTarget } from '../../chat-import-reader.ts'
import { scanFormat, discoverySchema, agentKind } from '../../chat-import-discovery.ts'
import { LOCAL_REFERENCE_SOURCE } from '../../local-locator.ts'
import { ConversationAvailability, type AvailabilityPass } from '../../conversation-availability.ts'
import { ALL_LOCAL_AGENTS, LOCAL_AGENT_LABEL, type LocalAgent } from '../../wire.ts'
import type {} from '../../index.ts'
import { memorySettings, type SourceSettingsHandle } from '../../settings.ts'
import { mountRemote } from '../../remote-mount.ts'
import { LOCAL_AGENT_TYPERT_MANIFEST } from '../../typert.ts'
import { LocalAgentRemote } from './remote.ts'
import { decodeLocalId, localCandidates, nameDefaultRoots, sessionOf, type LocalRoot } from './ids.ts'
import { localReferencePlugin } from './reference.ts'
import { localConversationRoots } from '../../local-conversation-reader.ts'
import { LOCAL_AGENT_SETTINGS_ID, defaultLocalAgentSettings, localAgentSettingsFromLegacy, localAgentSettingsSchema, type LocalAgentSettings } from './settings.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'reference-local-agent'

/** The services this source is built on. */
export const inject = ['references', 'storageDomain']

/** Registry id, and the `source` half of every reference this source owns. */
export const LOCAL_AGENT_SOURCE_ID = LOCAL_REFERENCE_SOURCE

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
  /** Turns one read may return, however many the caller asks for. */
  maxReadTurns?: number
  /** Whether the locations of database-backed Agents (opencode, mimocode, zcode) are added to the scanner's own. */
  sqlite?: boolean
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
  agents: z.array(z.union(AGENT_KINDS)).default([...AGENT_KINDS]),
  extraRoots: z.array(z.object({
    kind: z.union(AGENT_KINDS).default(DEFAULT_AGENT_KIND),
    path: z.string().default(''),
    name: z.string().default(''),
  })).default([]),
  scope: z.union(['workspace', 'all'] as const).default('all'),
  maxReadTurns: z.natural().default(20),
  sqlite: z.boolean().default(true),
})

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
  private roots: readonly ScanRoot[]
  /** The user's own choices for this source, stored by the core registry. */
  readonly preferences: SourceSettingsHandle<LocalAgentSettings>

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'referenceLocalAgents')
    this.settings = { ...defaults(), ...definedOnly(config) }
    const definition = { schema: localAgentSettingsSchema, defaults: defaultLocalAgentSettings(), fromLegacy: localAgentSettingsFromLegacy }
    // `references` is injected; the fallback only serves direct construction.
    this.preferences = ctx.get('references')?.defineSettings(LOCAL_AGENT_SETTINGS_ID, definition)
      ?? memorySettings(localAgentSettingsSchema, definition.defaults)
    this.roots = resolveRoots(this.settings, homedir())
  }

  protected async [Service.init](): Promise<void> {
    // Unknown keys pass the schema, so a profile written before the option was removed still loads.
    if ((this.settings as { discovery?: unknown }).discovery === 'builtin') {
      this.ctx.logger.warn("reference-local-agent: discovery: 'builtin' was removed; using the bundled scanner, which lists every Agent switched on in settings. Delete `discovery` from this row's config.")
    }
    this.ctx.effect(() => () => this.scanner.dispose(), 'reference-local-agent.scannerClose')
    this.ctx.effect(() => () => this.conversationAvailability.dispose(), 'reference-local-agent.availabilityClose')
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
  }

  /**
   * Scan locations of one Agent in id-issuing priority: defaults (the first unnamed),
   * the settings-page directory as `custom`, then deployment `extraRoots`.
   */
  namedRoots(agent: LocalAgent): LocalRoot[] {
    const home = homedir()
    const format = scanFormat(agent)
    const own = localConversationRoots()[format]
    const defaults = [...new Set([...(Array.isArray(own) ? own : own ? [own] : []), ...defaultAgentRoots(agent, home)].map(path => resolve(path)))]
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

  /**
   * List transcripts the scanner matches to `query`.
   * @param query - case-insensitive substring; empty means the most recent.
   * @param limit - maximum items to return.
   * @param signal - cancellation from the caller.
   * @returns matching transcripts, newest first, at most `limit`.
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
   * @returns matching transcripts, newest first, at most `limit`.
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
    const { explicit, ...old } = await this.pathTarget(id)
    const path = await assertLocalScope(this.ctx, { source: old.format, path: old.path, sessionId: old.sessionId })
    return { format: old.format, path, ...(explicit ? { sessionIds: [old.sessionId] } : {}) }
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

  /** The user's current source switches, for the Agents a deployment can configure. */
  private enabledAgentKinds(): ReadonlySet<AgentKind> {
    return new Set(this.preferences.get().enabledAgents.filter(isAgentKind))
  }

  /**
   * Read one window of turns from a transcript.
   * @param ref - a reference this source owns.
   * @param window - which turns to return.
   * @param signal - cancellation from the caller.
   * @returns the requested turns and their position in the conversation.
   */
  async read(ref: ReferenceRef, window: ReferenceWindow, signal?: AbortSignal): Promise<ReferenceSnapshot> {
    signal?.throwIfAborted()
    const target = chatImportTarget(ref.id) ?? await this.pathTarget(ref.id)
    const locator = { source: target.format, path: target.path, sessionId: target.sessionId }
    await assertLocalScope(this.ctx, locator, signal)
    const result = await readChatImport(this.ctx, ref, target, { ...window, limit: Math.min(window.limit, this.settings.maxReadTurns) }, signal)
    await assertLocalScope(this.ctx, locator, signal)
    return result
  }

  /**
   * The conversation an `<agent>:<relative path>[#<session>]` id names. Saved
   * references may still carry one, from before ids held the whole locator. It
   * is looked up in the configured locations, in the order they were searched then.
   * Callers check the resolved path against the allowed locations.
   */
  private async pathTarget(id: string): Promise<ChatImportTarget & { explicit: boolean }> {
    const missing = (reason: string) => new ReferenceAnythingError(`${JSON.stringify(id)} ${reason}. Select the conversation again with @.`, 'REFERENCE_NOT_FOUND')
    const value = decodeLocalId(id)
    if (!value || value.root) throw missing('does not name a local conversation')
    const format = scanFormat(value.agent)
    assertLocalSourceEnabled(this.ctx, format)
    if (isQueryKind(value.agent) && value.sessionId === undefined) throw missing('names a database but no conversation inside it')
    const candidates = localCandidates(value, this.roots.filter(root => root.kind === value.agent).map(({ path }) => ({ path })))
    for (const path of candidates ? [...candidates.named, ...candidates.fallback] : []) {
      const file = await stat(path).then(info => info.isFile(), () => false)
      if (file) return { format, path, sessionId: sessionOf(value), explicit: value.sessionId !== undefined }
    }
    throw missing('is not in any configured location')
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

/** Every configured directory, tagged with the agent that writes into it. */
function resolveRoots(settings: Required<Config>, home: string): ScanRoot[] {
  const roots: ScanRoot[] = []
  const seen = new Set<string>()
  const add = (kind: AgentKind, path: string): void => {
    if (!settings.sqlite && isQueryKind(kind)) return
    const key = `${kind}\0${path}`
    if (seen.has(key)) return
    seen.add(key)
    roots.push({ kind, path })
  }
  for (const kind of settings.agents) {
    for (const path of defaultAgentRoots(kind, home)) add(kind, path)
  }
  for (const extra of settings.extraRoots) {
    const path = expandRoot(extra.path, home)
    if (path !== undefined) add(extra.kind, path)
  }
  return roots
}

/** The schema's own defaults, as a plain object. */
function defaults(): Required<Config> {
  return Config({}) as Required<Config>
}

/** Drop absent keys so they do not overwrite defaults with undefined. */
function definedOnly(config: Config): Partial<Config> {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined)) as Partial<Config>
}
