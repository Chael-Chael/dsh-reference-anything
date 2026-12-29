import { z } from 'zod'
import type { InvocationDescriptor } from '@deepseek-ai/dsh-typert-protocol'
import { guideStateSchema, localAgentSchema, onboardingStatusSchema, providerSchema, settingsRecordSchema } from './wire.ts'

/**
 * One local-agent transcript as the `@` menu sees it.
 *
 * `id` is a source-scoped `kind:relPath` or an opaque import-only selection, not a `dsh-ref:` URI — the client
 * wraps it, the way it does for web chats, so the `'local-agent'` source string
 * stays hardcoded in exactly one place. Deliberately carries no `origin`: the
 * absolute path adds nothing a menu row can use and everything a screen-share
 * leaks.
 */
export const agentCandidateSchema = z.object({ id: z.string(), kind: z.string(), label: z.string(), provider: z.string(), updatedAt: z.number().optional(), referenceId: z.string().optional(), importOnly: z.boolean().optional(), importStatus: z.enum(['imported', 'partial', 'not-imported', 'archived']).optional(), warning: z.string().optional(), match: z.string().optional() }).readonly()
/** Every visible transcript in the session's scope, for local `@` filtering; `complete` is false when capped. */
export const agentCatalogSchema = z.object({ items: z.array(agentCandidateSchema), complete: z.boolean() }).readonly()
export const agentStatsSchema = z.object({ agent: localAgentSchema, conversations: z.number().int().nonnegative(), detected: z.boolean().optional(), error: z.string().optional(), unavailable: z.boolean().optional(), paths: z.array(z.string()).optional(), readable: z.boolean().optional() }).readonly()
// `origin` is the drive's own display path, shown under the candidate. It is
// never a download URL: those are signed with the account's credential and
// must not cross this wire.
export const driveCandidateSchema = z.object({
  id: z.string(), label: z.string(), provider: z.string(),
  origin: z.string().optional(), updatedAt: z.number().optional(),
  searchIncomplete: z.boolean().optional(), isDirectory: z.boolean().optional(),
}).strict().readonly()

export const localPluginCandidateSchema = z.object({
  id: z.string(),
  name: z.string(),
  label: z.string(),
  version: z.string().optional(),
  status: z.enum(['live', 'disabled', 'inert']),
  type: z.string().optional(),
  directory: z.string().optional(),
}).strict().readonly()
export type LocalPluginCandidate = z.infer<typeof localPluginCandidateSchema>

/**
 * Binds the calling session to the invocation, so the Host can scope a search
 * to the session's cwd. Reintroduced here after 0.3.0 handed file and session
 * lookup back to DSH's native Remotes and removed its last other caller.
 */
const agentLookup = { name: 'agent', wire: 'agentId', source: 'lookup' as const, lookup: 'agent' as const,
  codec: { mode: 'strict' as const, typeSymbol: '@deepseek-ai/dsh-session/types#SessionId', schema: z.string().min(1), create: () => z.string().min(1) } }

export const searchInputSchema = z.object({
  query: z.string(), provider: providerSchema.optional(), limit: z.number().int().min(1).max(100),
  /** Scan bodies only while fewer titles matched; the `@` menu sends its visible row count. */
  contentBelow: z.number().int().min(0).max(100).optional(),
}).readonly()
export const matchedViaSchema = z.enum(['recent', 'title', 'content'])
export const searchResultSchema = z.object({
  uriId: z.string(), provider: providerSchema, title: z.string(), url: z.string(), updatedAt: z.string(),
  turnCount: z.number().int().nonnegative(), partial: z.boolean(), syncedAt: z.string(),
  matchedVia: matchedViaSchema, snippet: z.string().optional(),
}).readonly()
export const extensionStateSchema = z.enum(['connected', 'disconnected', 'profile-required', 'profile-disconnected', 'daemon-offline'])
export const healthSchema = z.object({
  version: z.string(), daemon: z.string(), pluginInstalled: z.boolean(),
  daemonRunning: z.boolean(), extensionConnected: z.boolean(), extensionState: extensionStateSchema,
  extensionVersion: z.string().optional(), profileCount: z.number().int().nonnegative().optional(),
  latestExtensionVersion: z.string().optional(), extensionUpdateAvailable: z.boolean().optional(), extensionCompatible: z.boolean().optional(),
  opencliCompatible: z.boolean(), daemonVersion: z.string().optional(), daemonStale: z.boolean(),
  connectivityOk: z.boolean(), connectivityChecked: z.boolean(), pluginVersion: z.string().optional(), adapterCommandsReady: z.boolean(), adapterCompatible: z.boolean(), latestVersion: z.string().optional(), updateAvailable: z.boolean(),
  versionError: z.string().optional(), daemonError: z.string().optional(), pluginError: z.string().optional(), doctorError: z.string().optional(),
}).readonly()
export const browserProfileSchema = z.object({ id: z.string(), alias: z.string().optional(), connected: z.boolean(), isDefault: z.boolean() }).readonly()
export const openCliDiscoverySchema = z.object({
  found: z.boolean(), executable: z.string(), version: z.string(), error: z.string().optional(),
}).readonly()
export const packageUpdateStatusSchema = z.object({
  currentVersion: z.string(), latestVersion: z.string(), updateAvailable: z.boolean(),
  checkedAt: z.number().int().nonnegative(), releaseNotes: z.string().max(12_000).optional(), releaseUrl: z.string().url().optional(), error: z.string().optional(),
  currentReleaseNotes: z.string().max(12_000).optional(), currentReleaseUrl: z.string().url().optional(),
}).readonly()
export const packageUpdateResultSchema = z.object({
  version: z.string(), restartRequired: z.boolean(),
}).readonly()
export const providerStatsSchema = z.object({
  provider: providerSchema, conversations: z.number().int().nonnegative(), lastSyncedAt: z.string(),
  status: z.enum(['ready', 'syncing', 'error', 'empty']), error: z.string().optional(),
}).readonly()
export const syncStartSchema = z.object({ providers: z.array(providerSchema).min(1), mode: z.enum(['incremental', 'full']) }).readonly()
export const providerSyncProgressSchema = z.object({
  provider: providerSchema,
  phase: z.enum(['listing', 'syncing', 'complete', 'partial', 'failed', 'cancelled']),
  completed: z.number().int().nonnegative(), total: z.number().int().nonnegative(), error: z.string().optional(),
  signedOut: z.boolean().optional(),
}).readonly()
export const syncStatusSchema = z.object({
  jobId: z.string(), status: z.enum(['running', 'complete', 'partial', 'cancelled', 'failed']),
  providers: z.array(providerSchema), provider: providerSchema.optional(), completed: z.number(), total: z.number(),
  providerProgress: z.array(providerSyncProgressSchema), error: z.string().optional(),
}).readonly()
export const jobInputSchema = z.object({ jobId: z.string().min(1) }).readonly()

export const browseInputSchema = z.object({
  query: z.string(), provider: providerSchema.optional(),
  limit: z.number().int().min(1).max(100), offset: z.number().int().nonnegative(),
}).readonly()
export const managedConversationSchema = z.object({
  uriId: z.string(), provider: providerSchema, title: z.string(), url: z.string(), updatedAt: z.string(),
  turnCount: z.number().int().nonnegative(), partial: z.boolean(), syncedAt: z.string(), remoteMissing: z.boolean(),
}).readonly()
export const browsePageSchema = z.object({
  items: z.array(managedConversationSchema), total: z.number().int().nonnegative(),
}).readonly()
export const deleteInputSchema = z.object({ uriId: z.string().min(1) }).readonly()
export const storageStatsSchema = z.object({
  systemTempDirectory: z.string().optional(),
  bytes: z.number().int().nonnegative(), conversations: z.number().int().nonnegative(),
  remoteMissing: z.number().int().nonnegative().default(0), oldAccountConversations: z.number().int().nonnegative().default(0),
}).readonly()
export const clearProviderInputSchema = z.object({ provider: providerSchema }).readonly()
export const providerSyncStateSchema = z.object({
  provider: providerSchema, status: z.enum(['idle', 'running', 'cancelled', 'failed']),
  lastSyncAt: z.string(), lastCompleteScanAt: z.string(), error: z.string(),
}).readonly()
// OpenList wire DTOs intentionally omit every credential, storage addition,
// raw/signed URL, and server-supplied diagnostic.  The Host keeps those in its
// restricted credential file and translates failures to a generic message.
export const openListStatusSchema = z.object({
  state: z.enum(['install', 'downloading', 'running', 'failed', 'upgrade']), installed: z.boolean(),
  mode: z.enum(['managed', 'external']).optional(), version: z.string().optional(), endpoint: z.string().optional(),
  supportsRollback: z.boolean(), upgradeAvailable: z.boolean(), newerVersion: z.boolean().optional(), error: z.string().optional(),
}).strict().readonly()
export const openListDriverFieldSchema = z.object({
  name: z.string(), label: z.string(), type: z.enum(['text', 'password', 'number', 'boolean', 'select']), secret: z.boolean(), required: z.boolean(), hasDefault: z.boolean().optional(), default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  options: z.array(z.object({ label: z.string(), value: z.string() }).readonly()).optional(),
}).strict().readonly()
export const openListDriverSchema = z.object({ name: z.string(), description: z.string().optional(), quickAuth: z.boolean(), fields: z.array(openListDriverFieldSchema) }).strict().readonly()
export const openListMountSchema = z.object({
  id: z.string(), name: z.string(), driver: z.string(), enabled: z.boolean(), status: z.enum(['ready', 'disabled', 'error']).optional(), error: z.string().optional(),
  capacityUsed: z.number().nonnegative().optional(), capacityTotal: z.number().nonnegative().optional(),
  indexStatus: z.enum(['idle', 'running', 'complete', 'failed']).optional(), indexProgress: z.number().min(0).max(1).optional(), indexCount: z.number().nonnegative().optional(),
}).strict().readonly()
export const openListExternalConnectSchema = z.object({ endpoint: z.string().min(1), username: z.string().optional(), password: z.string().optional(), token: z.string().optional() }).strict().readonly()
export const openListMountCreateSchema = z.object({ id: z.string().min(1).optional(), mountPath: z.string().min(1), driver: z.string().min(1), addition: z.record(z.string(), z.unknown()), order: z.number().int().optional(), remark: z.string().optional() }).strict().readonly()
export const openListMountInputSchema = z.object({ id: z.string().min(1) }).strict().readonly()
export const openListDisableMountSchema = z.object({ id: z.string().min(1), disabled: z.boolean().optional() }).strict().readonly()
export const openListUpgradeInputSchema = z.object({ rollback: z.boolean().optional() }).strict().readonly()

export const chatImportCompatibilitySchema = z.object({
  state: z.enum(['ready', 'incompatible', 'unavailable', 'disabled', 'installing', 'restart-required']),
  version: z.string(), missing: z.array(z.string()), canUpgrade: z.boolean(), error: z.string().optional(),
}).strict().readonly()

/** Cordis service keys of the Remotes this package mounts; one per plugin that owns it. */
export const REMOTE_SERVICE_KEYS = {
  core: 'referenceAnything',
  webChat: 'referenceAnythingWebChat',
  localAgent: 'referenceAnythingLocalAgent',
  drive: 'referenceAnythingDrive',
  localPlugin: 'referenceAnythingLocalPlugin',
} as const
const CORE = REMOTE_SERVICE_KEYS.core
const WEB_CHAT = REMOTE_SERVICE_KEYS.webChat
const LOCAL_AGENT = REMOTE_SERVICE_KEYS.localAgent
const DRIVE = REMOTE_SERVICE_KEYS.drive
const LOCAL_PLUGIN = REMOTE_SERVICE_KEYS.localPlugin

/**
 * Typert identity of each Remote. Typert accepts one contribution per package
 * name, so each Remote, which a different plugin mounts, carries its own.
 */
export const REMOTE_PACKAGES = {
  core: 'dsh-reference-anything',
  webChat: 'dsh-reference-anything/web-chat',
  localAgent: 'dsh-reference-anything/local-agent',
  drive: 'dsh-reference-anything/cloud-drive',
  localPlugin: 'dsh-reference-anything/local-plugin',
} as const

/** One `@` menu row a third-party source offers through the core's generic Remote. */
export const referenceMenuItemSchema = z.object({
  id: z.string(), title: z.string(), subtitle: z.string().optional(), kind: z.string().optional(),
  updatedAt: z.number().optional(), match: z.string().optional(),
}).strict().readonly()
export const referenceMenuCatalogSchema = z.object({ items: z.array(referenceMenuItemSchema), complete: z.boolean() }).strict().readonly()
const menuSourceInput = z.object({ source: z.string().min(1).max(64) }).strict().readonly()
const menuSearchInput = z.object({ source: z.string().min(1).max(64), query: z.string().max(256), limit: z.number().int().min(1).max(100) }).strict().readonly()

export const driveStatusSchema = z.object({ systemTempDirectory: z.string() }).strict().readonly()

export const CORE_INVOCATIONS: readonly InvocationDescriptor[] = [
  descriptor(CORE, 'updateStatus', [], strict('PackageUpdateStatus', packageUpdateStatusSchema), true),
  descriptor(CORE, 'checkUpdate', [], strict('PackageUpdateStatus', packageUpdateStatusSchema), true),
  descriptor(CORE, 'installUpdate', [], strict('PackageUpdateResult', packageUpdateResultSchema), true),
  descriptor(CORE, 'settingsGet', [], strict('Settings', settingsRecordSchema)),
  descriptor(CORE, 'settingsUpdate', [{ name: 'settings', wire: 'settings', source: 'json', codec: strict('Settings', settingsRecordSchema) }], strict('Settings', settingsRecordSchema)),
  descriptor(CORE, 'onboardingGet', [], strict('OnboardingStatus', onboardingStatusSchema)),
  descriptor(CORE, 'onboardingSet', [{ name: 'input', wire: 'input', source: 'json', codec: strict('OnboardingInput', z.object({ guide: guideStateSchema }).strict()) }], strict('OnboardingStatus', onboardingStatusSchema)),
  descriptor(CORE, 'sources', [], strict('SourceIds', z.array(z.string())), true),
  descriptor(CORE, 'referenceCatalog', [{ name: 'input', wire: 'input', source: 'json', codec: strict('ReferenceMenuSourceInput', menuSourceInput) }], strict('ReferenceMenuCatalog', referenceMenuCatalogSchema), true),
  descriptor(CORE, 'referenceSearch', [{ name: 'input', wire: 'input', source: 'json', codec: strict('ReferenceMenuSearchInput', menuSearchInput) }], strict('ReferenceMenuItem[]', z.array(referenceMenuItemSchema)), true),
]

export const WEB_CHAT_INVOCATIONS: readonly InvocationDescriptor[] = [
  descriptor(WEB_CHAT, 'search', [{ name: 'input', wire: 'input', source: 'json', codec: strict('SearchInput', searchInputSchema) }], strict('SearchResult[]', z.array(searchResultSchema)), true),
  descriptor(WEB_CHAT, 'catalog', [], strict('ConversationCatalog', z.object({ items: z.array(searchResultSchema), complete: z.boolean(), bodies: z.boolean().optional() }).strict().readonly()), true),
  descriptor(WEB_CHAT, 'health', [], strict('Health', healthSchema), true),
  descriptor(WEB_CHAT, 'quickHealth', [], strict('Health', healthSchema), true),
  descriptor(WEB_CHAT, 'profiles', [], strict('BrowserProfile[]', z.array(browserProfileSchema)), true),
  descriptor(WEB_CHAT, 'discoverOpenCli', [], strict('OpenCliDiscovery', openCliDiscoverySchema), true),
  descriptor(WEB_CHAT, 'installOpenCli', [], strict('OpenCliDiscovery', openCliDiscoverySchema), true),
  descriptor(WEB_CHAT, 'installAdapter', [], strict('Boolean', z.boolean()), true),
  descriptor(WEB_CHAT, 'restartDaemon', [], strict('Boolean', z.boolean()), true),
  descriptor(WEB_CHAT, 'stats', [], strict('ProviderStats[]', z.array(providerStatsSchema))),
  descriptor(WEB_CHAT, 'tokenConnect', [{ name: 'input', wire: 'input', source: 'json', codec: strict('TokenConnect', z.object({ provider: z.enum(['deepseek', 'kimi', 'qwen', 'qianwen', 'doubao']), disconnect: z.boolean() }).strict()) }], strict('SettingsRecord', settingsRecordSchema), true),
  descriptor(WEB_CHAT, 'syncStart', [{ name: 'input', wire: 'input', source: 'json', codec: strict('SyncStart', syncStartSchema) }], strict('JobId', z.string())),
  descriptor(WEB_CHAT, 'syncStatus', [{ name: 'input', wire: 'input', source: 'json', codec: strict('JobInput', jobInputSchema) }], strict('SyncStatus?', syncStatusSchema.optional())),
  descriptor(WEB_CHAT, 'syncCancel', [{ name: 'input', wire: 'input', source: 'json', codec: strict('JobInput', jobInputSchema) }], strict('Boolean', z.boolean())),
  descriptor(WEB_CHAT, 'browse', [{ name: 'input', wire: 'input', source: 'json', codec: strict('BrowseInput', browseInputSchema) }], strict('BrowsePage', browsePageSchema), true),
  descriptor(WEB_CHAT, 'deleteConversation', [{ name: 'input', wire: 'input', source: 'json', codec: strict('DeleteInput', deleteInputSchema) }], strict('Boolean', z.boolean()), true),
  descriptor(WEB_CHAT, 'storageStats', [], strict('StorageStats', storageStatsSchema)),
  descriptor(WEB_CHAT, 'clearProvider', [{ name: 'input', wire: 'input', source: 'json', codec: strict('ClearProviderInput', clearProviderInputSchema) }], strict('Count', z.number().int().nonnegative()), true),
  descriptor(WEB_CHAT, 'clearRemoteMissing', [], strict('Count', z.number().int().nonnegative()), true),
  descriptor(WEB_CHAT, 'clearOldAccounts', [], strict('Count', z.number().int().nonnegative()), true),
  descriptor(WEB_CHAT, 'syncStates', [], strict('ProviderSyncState[]', z.array(providerSyncStateSchema))),
]

export const LOCAL_AGENT_INVOCATIONS: readonly InvocationDescriptor[] = [
  descriptor(LOCAL_AGENT, 'chatImportStatus', [], strict('ChatImportCompatibility', chatImportCompatibilitySchema)),
  descriptor(LOCAL_AGENT, 'chatImportUpgradeInstall', [], strict('ChatImportCompatibility', chatImportCompatibilitySchema), true),
  descriptor(LOCAL_AGENT, 'agentResume', [agentLookup, { name: 'input', wire: 'input', source: 'json', codec: strict('AgentResumeInput', z.object({ id: z.string().min(1) }).strict().readonly()) }], strict('ResumeSummary', z.string().min(1)), true),
  descriptor(LOCAL_AGENT, 'agentImport', [agentLookup, { name: 'input', wire: 'input', source: 'json', codec: strict('AgentImportInput', z.object({ id: z.string().min(1) }).strict().readonly()) }], strict('ImportedSessionId', z.string().min(1)), true),
  descriptor(LOCAL_AGENT, 'agentSearch', [agentLookup, { name: 'input', wire: 'input', source: 'json', codec: strict('AgentSearchInput', z.object({ query: z.string(), limit: z.number().int().min(1).max(100), kind: localAgentSchema.optional() }).readonly()) }], strict('AgentCandidate[]', z.array(agentCandidateSchema)), true),
  descriptor(LOCAL_AGENT, 'agentCatalog', [agentLookup], strict('AgentCatalog', agentCatalogSchema), true),
  descriptor(LOCAL_AGENT, 'agentStats', [], strict('AgentStats[]', z.array(agentStatsSchema)), true),
]

export const DRIVE_INVOCATIONS: readonly InvocationDescriptor[] = [
  // No session lookup, unlike `agentSearch`: a drive is the same drive from
  // every workspace, so there is nothing to scope the query to.
  descriptor(DRIVE, 'driveSearch', [{ name: 'input', wire: 'input', source: 'json', codec: strict('DriveSearchInput', z.object({ query: z.string(), limit: z.number().int().min(1).max(100) }).readonly()) }], strict('DriveCandidate[]', z.array(driveCandidateSchema)), true),
  descriptor(DRIVE, 'openDownloadDirectory', [], strict('Boolean', z.boolean()), true),
  descriptor(DRIVE, 'openListStatus', [], strict('OpenListStatus', openListStatusSchema), true),
  descriptor(DRIVE, 'openListInstall', [], strict('OpenListStatus', openListStatusSchema), true),
  descriptor(DRIVE, 'openListUpgrade', [{ name: 'input', wire: 'input', source: 'json', codec: strict('OpenListUpgradeInput', openListUpgradeInputSchema) }], strict('OpenListStatus', openListStatusSchema), true),
  descriptor(DRIVE, 'openListConnectExternal', [{ name: 'input', wire: 'input', source: 'json', codec: strict('OpenListExternalConnect', openListExternalConnectSchema) }], strict('OpenListStatus', openListStatusSchema), true),
  descriptor(DRIVE, 'openListDisconnect', [], strict('OpenListStatus', openListStatusSchema), true),
  descriptor(DRIVE, 'openListDrivers', [], strict('OpenListDriver[]', z.array(openListDriverSchema)), true),
  descriptor(DRIVE, 'openListMounts', [], strict('OpenListMount[]', z.array(openListMountSchema)), true),
  descriptor(DRIVE, 'openListCreateMount', [{ name: 'input', wire: 'input', source: 'json', codec: strict('OpenListMountCreate', openListMountCreateSchema) }], strict('OpenListMount', openListMountSchema), true),
  descriptor(DRIVE, 'openListDisableMount', [{ name: 'input', wire: 'input', source: 'json', codec: strict('OpenListDisableMountInput', openListDisableMountSchema) }], strict('Boolean', z.boolean()), true),
  descriptor(DRIVE, 'openListRemoveMount', [{ name: 'input', wire: 'input', source: 'json', codec: strict('OpenListMountInput', openListMountInputSchema) }], strict('Boolean', z.boolean()), true),
  descriptor(DRIVE, 'openListReindex', [{ name: 'input', wire: 'input', source: 'json', codec: strict('OpenListMountInput', openListMountInputSchema) }], strict('OpenListReindex', z.object({ supported: z.boolean(), reason: z.string().optional() }).readonly()), true),
  descriptor(DRIVE, 'driveStatus', [], strict('DriveStatus', driveStatusSchema), true),
]

export const LOCAL_PLUGIN_INVOCATIONS: readonly InvocationDescriptor[] = [
  descriptor(LOCAL_PLUGIN, 'localPlugins', [], strict('LocalPluginCandidate[]', z.array(localPluginCandidateSchema)), true),
]

/** Every invocation, across all Remotes. */
export const REFERENCE_ANYTHING_INVOCATIONS: readonly InvocationDescriptor[] = [
  ...CORE_INVOCATIONS, ...WEB_CHAT_INVOCATIONS, ...LOCAL_AGENT_INVOCATIONS, ...DRIVE_INVOCATIONS, ...LOCAL_PLUGIN_INVOCATIONS,
]

function strict(type: string, schema: z.ZodType): { mode: 'strict'; typeSymbol: string; schema: z.ZodType; create: () => z.ZodType } {
  return { mode: 'strict', typeSymbol: `dsh-reference-anything#${type}`, schema, create: () => schema }
}

function descriptor(
  service: string,
  method: string,
  parameters: InvocationDescriptor['parameters'],
  result: NonNullable<InvocationDescriptor['result']>,
  cancelled = false,
): InvocationDescriptor {
  return {
    id: `dsh-reference-anything#${service}/${method}`,
    service, namespace: service, method,
    invocation: { kind: 'direct' }, parameters,
    ...(cancelled ? { cancellation: { parameter: 'signal' } } : {}), result,
  }
}
