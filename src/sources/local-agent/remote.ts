/** Remote for the local-agent source: `@` discovery, statistics, and Chat Import. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { createHash } from 'node:crypto'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { z } from 'zod'
import { AgentScanCache } from '../../agent-scan-cache.ts'
import { agentKind, discoverySchema, scanFormat } from '../../chat-import-discovery.ts'
import { chatImportCompatibility, upgradeChatImport } from '../../chat-import-compatibility.ts'
import type { AgentCandidate, AgentStats } from '../../client/remote.ts'
import { REMOTE_SERVICE_KEYS } from '../../contract.ts'
import { localConversationRoots } from '../../local-conversation-reader.ts'
import { ALL_LOCAL_AGENTS, LOCAL_AGENT_LABEL, type LocalAgent } from '../../wire.ts'
import type { AvailabilityPass } from '../../conversation-availability.ts'
import { inWorkspace } from './path.ts'
import { hostQueryPhases, timeHostQuery } from '../../query-timing.ts'
import { expandRoot } from './registry.ts'
import type { LocalAgentService } from './index.ts'

const importedItemSchema = z.object({
  status: z.string(), sessionId: z.string().min(1).optional(),
  error: z.string().optional(), reason: z.string().optional(), skipReason: z.string().optional(),
})
const chatImportResultSchema = z.discriminatedUnion('mode', [
  importedItemSchema.extend({ mode: z.literal('single') }),
  z.object({ mode: z.literal('batch'), results: z.array(importedItemSchema) }),
])

declare module '@deepseek-ai/cordis' {
  interface Context {
    chatImport: {
      readConversation?(input: { format: string; path: string; sessionId?: string; limit?: number; before?: number; revision?: string; detail?: 'summary' | 'full' }, signal?: AbortSignal): Promise<unknown>
      discoveryRoots?(): Record<string, string | string[] | null>
      scanDiscover(input: { format?: string; path?: string; query?: string }, signal?: AbortSignal): Promise<unknown>
      importPath(input: { format: string; path: string; sessionIds?: string[] }, signal?: AbortSignal): Promise<unknown>
      resumeSummary(input: { format: 'claude' | 'codex'; path: string }, signal?: AbortSignal): Promise<unknown>
    }
  }
}

/** Transcripts whose availability is checked concurrently per step. */
const AVAILABILITY_BATCH = 8
/** Rows one catalog may carry; past this the menu falls back to Host search. */
export const AGENT_CATALOG_MAX = 2000
/** Import-only selections remembered per Remote; above the catalog cap so a listed row stays pickable. */
const SCANNED_TARGETS_MAX = 5000

/**
 * The lowercased text a query is matched against: title, project and transcript
 * path, joined by a separator no single-token query can span. The `@` menu
 * applies the same substring test to it locally.
 */
export function agentMatchText(row: { title?: string | null; project?: string | null; sourcePath?: string | null }): string {
  return [row.title, row.project, row.sourcePath].filter(Boolean).join('\n').toLowerCase()
}

/** Whether a path exists; its content is not looked at. */
async function folderExists(path: string): Promise<boolean> {
  try { await access(path); return true } catch { return false }
}

/** Scan requests for the enabled agents: deployment roots, defaults and custom directories. */
function scanRequests(agents: LocalAgentService): Array<{ format: string; path?: string }> {
  const settings = agents.preferences.get()
  const requests: Array<{ format: string; path?: string }> = agents.discoveryPolicy().roots
    .filter(root => settings.enabledAgents.includes(root.kind as LocalAgent)).map(root => ({ format: scanFormat(root.kind), path: root.path }))
  for (const kind of ALL_LOCAL_AGENTS) {
    if (!settings.enabledAgents.includes(kind)) continue
    const format = scanFormat(kind)
    requests.push({ format })
    const custom = expandRoot(settings.agentDirectories[kind] ?? '', homedir())
    if (custom) requests.push({ format, path: custom })
  }
  return requests
}

export class LocalAgentRemote extends TypertRemoteService {
  constructor(ctx: Context) { super(ctx, REMOTE_SERVICE_KEYS.localAgent) }
  async chatImportStatus() { return chatImportCompatibility(this.ctx) }
  async chatImportUpgradeInstall(signal: AbortSignal) {
    await upgradeChatImport(this.ctx, signal)
    return this.chatImportStatus()
  }
  // Import status only decorates rows: answer from the last snapshot and refresh behind it.
  private readonly agentScans = new AgentScanCache(2_000, true)
  private readonly scannedTargets = new Map<string, { owner: string; policy: string; format: string; path: string; sessionIds: string[] }>()

  async agentResume(_agent: Agent, input: { id: string }, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    await this.ensureScannedSelection(_agent, input.id, signal)
    const importer = this.ctx.get('chatImport')
    if (typeof importer?.resumeSummary !== 'function') throw new Error('Chat Import API unavailable. Open Reference Anything settings → Local Agent conversations to check compatibility and upgrade, then restart DSH.')
    const agents = this.ctx.get('referenceLocalAgents')
    if (!agents) throw new Error('Local agent conversations are unavailable.')
    const { format, path } = await agents.importTarget(input.id)
    if (format !== 'claude' && format !== 'codex') throw new Error('Chat Import Resume supports Claude Code and Codex only.')
    signal.throwIfAborted()
    const result = await importer.resumeSummary({ format, path }, signal)
    return z.object({ summary: z.string().min(1) }).parse(result).summary
  }

  async agentImport(_agent: Agent, input: { id: string }, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    const importer = this.ctx.get('chatImport')
    if (typeof importer?.importPath !== 'function') throw new Error('Chat Import API unavailable. Open Reference Anything settings → Local Agent conversations to check compatibility and upgrade, then restart DSH.')
    const agents = this.ctx.get('referenceLocalAgents')
    if (!agents) throw new Error('Local agent conversations are unavailable.')
    await this.ensureScannedSelection(_agent, input.id, signal)
    const scanned = input.id.startsWith('scan:') || input.id.includes(':chat-import:')
      ? this.scannedTargets.get(`${_agent.session.header.id}:${input.id}`) : undefined
    const target = scanned ? { format: scanned.format, path: scanned.path, sessionIds: scanned.sessionIds } : await agents.importTarget(input.id)
    signal.throwIfAborted()
    const result = await importer.importPath(target, signal)
    const parsed = chatImportResultSchema.parse(result)
    const items = parsed.mode === 'single' ? [parsed] : parsed.results
    if (items.length !== 1) throw new Error('Expected exactly one imported conversation; no conversation was opened.')
    const item = items[0]!
    if (!['imported', 'replaced', 'already-imported', 'appended'].includes(item.status) || !item.sessionId) {
      throw new Error(`Conversation was not imported (${item.status}): ${item.error ?? item.reason ?? item.skipReason ?? ''}`)
    }
    return item.sessionId
  }

  /**
   * Discovery for the `@` menu's local-agent group.
   *
   * Resolved optionally rather than injected: the core Remote must
   * still load in a profile where the local-agent plugin is switched off, and an
   * absent service means an empty group, not a broken composer. Workspace
   * scoping takes the session's own cwd, so a Web server serving projects from
   * anywhere still scopes to the project the user is in.
   */
  agentSearch(agent: Agent, input: { query: string; limit: number; kind?: LocalAgent }, signal: AbortSignal) {
    return timeHostQuery('agents', input.query, () => this.searchAgents(agent, input, signal))
  }

  /**
   * Every visible transcript of the session's scope, newest first, with the
   * text the Host's own query matches on (`match`), so the `@` menu can filter
   * locally on each keystroke. Metadata only: it grants nothing, exactly like
   * {@link agentSearch}. `complete` is false when the cap cut the list.
   */
  async agentCatalog(agent: Agent, signal: AbortSignal): Promise<{ items: AgentCandidate[]; complete: boolean }> {
    const items = await timeHostQuery('agents-catalog', '', () => this.searchAgents(agent, { query: '', limit: AGENT_CATALOG_MAX }, signal, true))
    return { items, complete: items.filter(row => row.warning === undefined).length < AGENT_CATALOG_MAX }
  }

  /**
   * Run the scans a first `@` would otherwise wait for: the transcript scan
   * (cached in the scanner) and the Chat Import status scan (cached here).
   * Best effort and silent; called once when this Remote mounts.
   */
  async warm(signal: AbortSignal): Promise<void> {
    const agents = this.ctx.get('referenceLocalAgents')
    if (agents === undefined) return
    const importer = this.ctx.get('chatImport')
    await Promise.all(scanRequests(agents).map(async request => {
      try {
        const phase = hostQueryPhases(`agents-warm ${request.format}${request.path ? ' (custom path)' : ''}`)
        const scanned = await agents.scanner.scanDiscover(request, signal)
        phase.mark('scan')
        phase.done(`sessions=${scanned.sessions.length}`)
        if (importer?.scanDiscover) {
          await this.agentScans.read(importer, '', JSON.stringify([request.format, request.path ?? null]),
            () => importer.scanDiscover({ format: request.format, ...(request.path ? { path: request.path } : {}) }, AbortSignal.any([signal, AbortSignal.timeout(30_000)])), signal)
        }
      } catch { /* A failed warm-up only means the first query scans as before. */ }
    }))
  }

  private async searchAgents(agent: Agent, input: { query: string; limit: number; kind?: LocalAgent }, signal: AbortSignal, withMatch = false): Promise<AgentCandidate[]> {
    const agents = this.ctx.get('referenceLocalAgents')
    if (agents === undefined) return []
    const importer = this.ctx.get('chatImport')
    {
      const settings = agents.preferences.get()
      const policy = agents.discoveryPolicy()
      const requests = scanRequests(agents)
      const phases = hostQueryPhases(withMatch ? 'agents-catalog phases' : 'agents phases')
      const candidates: AgentCandidate[] = []
      const discovered: z.infer<typeof discoverySchema>['sessions'] = []
      const warnings: AgentCandidate[] = []
      const seen = new Set<string>()
      const owner = agent.session.header.id
      // Scope before scanning and deduplicate explicit roots repeated by settings.
      const scannedRequests = new Set<string>()
      const matchingRequests = new Set<string>()
      for (const request of requests) {
        const kind = agentKind(request.format) as LocalAgent
        if ((input.kind && kind !== input.kind) || !settings.enabledAgents.includes(kind)) continue
        const requestKey = JSON.stringify([request.format, request.path ?? null])
        if (scannedRequests.has(requestKey)) continue
        scannedRequests.add(requestKey)
        signal.throwIfAborted()
        try {
          const result = await agents.scanner.scanDiscover(request, signal)
          for (const warning of result.warnings) warnings.push({ id: `warning:${warnings.length}`, kind: 'scan-warning', label: warning.format, provider: '', warning: `${warning.target}: ${warning.error}` })
          for (const row of result.sessions) {
            const query = input.query.trim().toLowerCase()
            if (query && !agentMatchText(row).includes(query)) continue
            const key = JSON.stringify([row.format, row.sourcePath, row.sessionId])
            if ((input.kind && agentKind(row.format) !== input.kind) || seen.has(key) || (policy.scope === 'workspace' && !inWorkspace(row.cwd ?? '', agent.session.header.cwd ?? process.cwd()))) continue
            seen.add(key)
            matchingRequests.add(requestKey)
            discovered.push({ ...row })
          }
        } catch (error) {
          signal.throwIfAborted()
          warnings.push({ id: `warning:${warnings.length}`, kind: 'scan-warning', label: request.format, provider: '', warning: error instanceof Error ? error.message : String(error) })
        }
      }
      phases.mark('scan')
      if (importer?.scanDiscover) {
        const statuses = new Map<string, z.infer<typeof discoverySchema>['sessions'][number]['importStatus']>()
        // Import status is only needed for matched references; avoid competing corpus scans on every keystroke.
        await Promise.all([...matchingRequests].map(async key => {
          const [format, path] = JSON.parse(key) as [string, string | null]
          try {
            const result = await this.agentScans.read(importer, '', key,
              () => importer.scanDiscover({ format, ...(path ? { path } : {}) }, AbortSignal.timeout(2_000)), AbortSignal.any([signal, AbortSignal.timeout(2_000)]))
            for (const row of result.sessions) statuses.set(JSON.stringify([row.format, row.sourcePath, row.sessionId]), row.importStatus)
          } catch { signal.throwIfAborted() }
        }))
        for (const row of discovered) row.importStatus = statuses.get(JSON.stringify([row.format, row.sourcePath, row.sessionId]))
      }
      phases.mark('importStatus')
      discovered.sort((a, b) => (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0))
      // Availability stats each transcript's files: check a batch at once, keep newest-first order.
      const pass: AvailabilityPass = new Map()
      const resolved: Array<{ row: typeof discovered[number]; visible: boolean; referenceId: string | undefined }> = []
      for (let offset = 0; offset < discovered.length; offset += AVAILABILITY_BATCH) {
        signal.throwIfAborted()
        if (resolved.filter(item => item.visible && (item.referenceId || settings.showImport)).length >= input.limit) break
        resolved.push(...await Promise.all(discovered.slice(offset, offset + AVAILABILITY_BATCH).map(async row => {
          const visible = await agents.conversationAvailability.visible({ format: row.format, path: row.sourcePath, sessionId: row.sessionId }, pass)
          return { row, visible, referenceId: visible ? await agents.referenceForDiscovered(agentKind(row.format), row.sourcePath, row.sessionId) : undefined }
        })))
      }
      phases.mark('availability')
      for (const { row, visible, referenceId } of resolved) {
        signal.throwIfAborted()
        if (candidates.length >= input.limit) break
        if (!visible) continue
        const kind = agentKind(row.format)
        if (!referenceId && !settings.showImport) continue
        // Stable across searches, so a cached catalog row still resolves when picked.
        const id = referenceId ?? `scan:${createHash('sha256').update(JSON.stringify([row.format, row.sourcePath, row.sessionId])).digest('base64url').slice(0, 32)}`
        if (!referenceId || referenceId.includes(':chat-import:')) {
          this.scannedTargets.set(`${owner}:${id}`, { owner, policy: JSON.stringify(settings), format: row.format, path: row.sourcePath, sessionIds: [row.sessionId] })
          if (this.scannedTargets.size > SCANNED_TARGETS_MAX) this.scannedTargets.delete(this.scannedTargets.keys().next().value!)
        }
        candidates.push({ id, kind, label: row.title || row.sessionId, provider: LOCAL_AGENT_LABEL[kind as LocalAgent] ?? row.format,
          ...(referenceId ? { referenceId } : { importOnly: true }), importStatus: row.importStatus,
          ...(row.lastActiveAt == null ? {} : { updatedAt: row.lastActiveAt }),
          ...(withMatch ? { match: agentMatchText(row) } : {}) })
      }
      phases.mark('rows')
      phases.done(`discovered=${discovered.length} rows=${candidates.length}`)
      return [...warnings, ...candidates]
    }
  }

  /**
   * Conversation counts of the Agents that are on. One that is off is never scanned:
   * the only thing asked is whether its folder exists, so the settings page can offer its switch.
   */
  async agentStats(signal: AbortSignal) {
    signal.throwIfAborted()
    const agents = this.ctx.get('referenceLocalAgents')
    if (agents === undefined) return []
    const settings = agents.preferences.get()
    const rows: AgentStats[] = []
    for (const kind of settings.enabledAgents) {
      const format = scanFormat(kind)
      signal.throwIfAborted()
      const sessions = new Set<string>()
      const errors: string[] = []
      const custom = expandRoot(settings.agentDirectories[kind] ?? '', homedir())
      for (const path of custom ? [undefined, custom] : [undefined]) {
        try {
          const result = discoverySchema.parse(await agents.scanner.scanDiscover({ format, ...(path ? { path } : {}) }, signal))
          const pass: AvailabilityPass = new Map()
          for (const row of result.sessions) {
            if (await agents.conversationAvailability.visible({ format: row.format, path: row.sourcePath, sessionId: row.sessionId }, pass)) sessions.add(JSON.stringify([row.sourcePath, row.sessionId]))
          }
          errors.push(...result.warnings.map(warning => `${warning.target}: ${warning.error}`))
        } catch (error) {
          signal.throwIfAborted()
          errors.push(error instanceof Error ? error.message : String(error))
        }
      }
      rows.push({ agent: kind, conversations: sessions.size, ...(errors.length ? { error: errors.join('\n') } : {}) })
    }
    for (const agent of ALL_LOCAL_AGENTS) if (!settings.enabledAgents.includes(agent)) rows.push({ agent, conversations: 0 })
    const roots = localConversationRoots()
    return Promise.all(rows.map(async row => {
      const root = roots?.[scanFormat(row.agent)]
      const custom = settings.agentDirectories[row.agent]
      const paths = [...new Set([...(Array.isArray(root) ? root : root ? [root] : []), ...(custom ? [custom] : [])])]
      const detected = row.conversations > 0 || (await Promise.all(paths.map(path => folderExists(expandRoot(path, homedir()) ?? path)))).includes(true)
      return { ...row, detected, ...(roots ? { paths } : {}), readable: true }
    }))
  }

  /**
   * An import-only row must be one this session can see. The menu may show
   * rows from a catalog another session of the same workspace loaded, so a
   * row this session has not registered is checked by listing this session's
   * own visible rows (scans are cached) before refusing it.
   */
  private async ensureScannedSelection(agent: Agent, id: string, signal: AbortSignal): Promise<void> {
    if (!id.startsWith('scan:') && !id.includes(':chat-import:')) return
    if (!this.scannedSelection(agent, id)) await this.searchAgents(agent, { query: '', limit: AGENT_CATALOG_MAX }, signal)
    if (!this.scannedSelection(agent, id)) throw new Error('Conversation selection expired. Search and select it again.')
  }

  private scannedSelection(agent: Agent, id: string): boolean {
    const selected = this.scannedTargets.get(`${agent.session.header.id}:${id}`)
    return selected !== undefined && selected.owner === agent.session.header.id
      && selected.policy === JSON.stringify(this.ctx.get('referenceLocalAgents')?.preferences.get())
  }
}
