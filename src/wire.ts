/** JSON-compatible schema shared by the Host Remote and browser client. */
import { z } from 'zod'

export const providerSchema = z.enum(['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi', 'qwen', 'qianwen', 'doubao'])
export type ChatProvider = z.infer<typeof providerSchema>
export const ALL_PROVIDERS: readonly ChatProvider[] = providerSchema.options

export const READABLE_LOCAL_AGENTS = ['claude-code', 'codex', 'cursor', 'qoder', 'reasonix', 'openclaw', 'kimi', 'grokbuild', 'hermes', 'gemini-cli', 'pi', 'opencode', 'mimocode', 'zcode'] as const
export const IMPORT_ONLY_AGENTS = ['antigravity', 'kilocode', 'chatgpt', 'workbuddy', 'qwen', 'continue', 'cline', 'goose', 'dsh4', 'zed', 'crush', 'teleagent', 'trae', 'vibe', 'dsh', 'omp', 'copilot-vscode', 'copilot-cli', 'doubao', 'codebuddy', 'codearts', 'opencowork', 'cherrystudio', 'jcode'] as const
export const localAgentSchema = z.enum([...READABLE_LOCAL_AGENTS, ...IMPORT_ONLY_AGENTS])
export type LocalAgent = z.infer<typeof localAgentSchema>
export const ALL_LOCAL_AGENTS: readonly LocalAgent[] = localAgentSchema.options
/**
 * Agents that are on until the user decides. Written out, not derived from
 * {@link ALL_LOCAL_AGENTS}: an Agent added in a later version is not listed here,
 * so it starts switched off and is never read without the user asking for it.
 */
export const DEFAULT_ENABLED_AGENTS: readonly LocalAgent[] = [
  'claude-code', 'codex', 'cursor', 'qoder', 'reasonix', 'openclaw', 'kimi', 'grokbuild', 'hermes', 'gemini-cli', 'pi', 'opencode', 'mimocode', 'zcode',
  'antigravity', 'kilocode', 'chatgpt', 'workbuddy', 'qwen', 'continue', 'cline', 'goose', 'dsh4', 'zed', 'crush', 'teleagent', 'trae', 'vibe', 'dsh', 'omp',
  'copilot-vscode', 'copilot-cli', 'doubao', 'codebuddy', 'codearts', 'opencowork',
]
export const LOCAL_AGENT_LABEL: Readonly<Record<LocalAgent, string>> = {
  'copilot-vscode': 'Copilot VS Code', 'copilot-cli': 'Copilot CLI', doubao: 'Doubao',
  codebuddy: 'CodeBuddy Code', codearts: 'CodeArts', opencowork: 'openCoWork', cherrystudio: 'Cherry Studio', jcode: 'jcode',
  'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', qoder: 'Qoder', reasonix: 'Reasonix',
  openclaw: 'OpenClaw', kimi: 'Kimi', grokbuild: 'Grok Build', hermes: 'Hermes', 'gemini-cli': 'Gemini CLI',
  pi: 'Pi', omp: 'oh-my-pi', opencode: 'opencode', mimocode: 'mimocode', zcode: 'zcode',
  antigravity: 'Antigravity', kilocode: 'Kilo Code', chatgpt: 'ChatGPT', workbuddy: 'WorkBuddy', qwen: 'Qwen Code',
  continue: 'Continue', cline: 'Cline', goose: 'Goose', dsh4: 'DSH4', zed: 'Zed', crush: 'Crush', teleagent: 'TeleAgent', trae: 'Trae Work', vibe: 'Mistral Vibe', dsh: 'DSH',
}

export const pickerSourceSchema = z.enum(['commands', 'skills', 'files', 'sessions', 'agents', 'conversations', 'drives', 'plugins'])
export type PickerSource = z.infer<typeof pickerSourceSchema>
export const pickerSortSchema = z.enum(['name', 'updated'])
export type PickerSort = z.infer<typeof pickerSortSchema>

const pickerSourceSettingsSchema = z.object({
  enabled: z.boolean(),
  order: z.number().int().min(0).max(100),
  limit: z.number().int().min(1).max(50),
  maxCandidates: z.number().int().min(1).max(50).default(50),
  sort: pickerSortSchema.default('updated'),
  /** Optional extra token for `@token:` scoped searches. */
  shortcut: z.string().regex(/^[^@:\s/]*(,[^@:\s/]+)*$/u).max(32).default(''),
  aliases: z.array(z.string().regex(/^[^@:\s/]+$/u).max(32)).optional(),
  sourceAliases: z.record(z.string(), z.array(z.string().regex(/^[^@:\s/]+$/u).max(32))).optional(),
})
export type PickerSourceSettings = z.infer<typeof pickerSourceSettingsSchema>
export { pickerSourceSettingsSchema }

/** The stored row count that means "not chosen by the user". */
export const DEFAULT_PICKER_LIMIT = 6
/** The one drive failure the user can fix in Windows; the settings page explains it instead of showing this text. */
export const DRIVE_STORE_UNREADABLE = 'The cloud-drive folder cannot be read'
/**
 * Rows one `@` menu group shows before it is expanded.
 * @param limit - the group's stored row count; any other number than the default is the user's own and always applies.
 * @param searching - whether the user typed a search.
 * @param exact - `picker.exactRows`: the user asked for the default number itself.
 */
export function pickerRows(limit: number, searching: boolean, exact = false): number {
  return limit === DEFAULT_PICKER_LIMIT && !searching && !exact ? 3 : limit
}

/** Settings a registered group starts with until the user changes them. */
export function defaultGroupSettings(order: number, aliases: readonly string[] = []): PickerSourceSettings {
  return { enabled: true, order, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: [...aliases] }
}

export const agentActionsSchema = z.object({
  showImport: z.boolean().default(true),
  showSummary: z.boolean().default(false),
  skipConfirmation: z.boolean().default(false),
})
export type AgentActionsSettings = z.infer<typeof agentActionsSchema>

export const pickerSettingsSchema = z.object({
  displayMode: z.enum(['collapse', 'native-scroll']).default('collapse'),
  /** The user typed the number that otherwise means "not chosen", so it applies literally. */
  exactRows: z.boolean().optional(),
  /** minimal: Lucide line icons; vivid: animated Kubai icons. Visual only, so not part of samePickerSettings. */
  iconStyle: z.enum(['minimal', 'vivid']).default('minimal'),
  iconColor: z.string().regex(/^(#[0-9a-fA-F]{6}|multi)$/).default('#4176e6'),
  iconCustomColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  commands: pickerSourceSettingsSchema,
  skills: pickerSourceSettingsSchema,
  files: pickerSourceSettingsSchema,
  sessions: pickerSourceSettingsSchema,
  // Defaulted, unlike its neighbours, because this key arrived after settings
  // were already on disk. `settingsRecordSchema` is the durable read boundary:
  // a saved record that has `picker` but predates this key would fail the whole
  // parse without it, and the medium — every setting in it — would be rejected.
  // Any key added here from now on needs the same treatment.
  agents: pickerSourceSettingsSchema.extend(agentActionsSchema.shape).default({ showImport: true, showSummary: false, skipConfirmation: false, enabled: true, order: 25, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['agent', 'cc', 'claude-code', 'codex', 'cursor', 'gemini-cli', 'qoder', 'reasonix', 'openclaw', 'hermes', 'pi', 'omp', 'grokbuild', 'grok-build', 'kimi-cli', 'kimi-code', 'opencode', 'mimocode', 'mimo', 'zcode'] }),
  conversations: pickerSourceSettingsSchema,
  // Defaulted for the same reason as `agents` above: it arrived later still.
  drives: pickerSourceSettingsSchema.default({ enabled: true, order: 35, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['drive'] }),
  plugins: pickerSourceSettingsSchema.extend({
    onlyLive: z.boolean().default(false),
    showDeepSeek: z.boolean().default(true),
  }).default({ enabled: true, order: 40, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['plugin'], onlyLive: false, showDeepSeek: true }),
  /** Groups other plugins register, by group id. */
  groups: z.record(z.string(), pickerSourceSettingsSchema).default({}),
})
export type PickerSettings = z.infer<typeof pickerSettingsSchema>
export type PickerDisplayMode = PickerSettings['displayMode']
export const inputRenderModeSchema = z.enum(['pill', 'raw-text'])
export type InputRenderMode = z.infer<typeof inputRenderModeSchema>

/** Defaults used before the user saves the General section. Groups of other plugins start at 50, so commands and skills stay last. */
export function defaultPickerSettings(): PickerSettings {
  return {
    displayMode: 'collapse',
    iconStyle: 'minimal',
    iconColor: '#4176e6',
    commands: { enabled: true, order: 90, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['command'] },
    skills: { enabled: true, order: 95, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['skill'] },
    files: { enabled: true, order: 10, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['file'] },
    sessions: { enabled: true, order: 20, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['session'] },
    agents: { showImport: true, showSummary: false, skipConfirmation: false, enabled: true, order: 15, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['agent', 'cc', 'claude-code', 'codex', 'cursor', 'gemini-cli', 'qoder', 'reasonix', 'openclaw', 'hermes', 'pi', 'omp', 'grokbuild', 'grok-build', 'kimi-cli', 'kimi-code', 'opencode', 'mimocode', 'mimo', 'zcode'] },
    conversations: { enabled: true, order: 30, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['chat'] },
    drives: { enabled: true, order: 35, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['drive'] },
    plugins: { enabled: true, order: 40, limit: 6, maxCandidates: 50, sort: 'updated', shortcut: '', aliases: ['plugin'], onlyLive: false, showDeepSeek: true },
    groups: {},
  }
}

/** Picker settings have a fixed schema, so explicit comparison is cheap and stable. */
export function samePickerSettings(left: PickerSettings, right: PickerSettings): boolean {
  if (JSON.stringify(left.groups ?? {}) !== JSON.stringify(right.groups ?? {})) return false
  if (left.displayMode !== right.displayMode || Boolean(left.exactRows) !== Boolean(right.exactRows) || left.agents.showImport !== right.agents.showImport || left.agents.showSummary !== right.agents.showSummary || left.agents.skipConfirmation !== right.agents.skipConfirmation) return false
  return pickerSourceSchema.options.every(key =>
    left[key].enabled === right[key].enabled &&
    left[key].order === right[key].order &&
    left[key].limit === right[key].limit &&
    left[key].maxCandidates === right[key].maxCandidates &&
    left[key].sort === right[key].sort &&
    left[key].shortcut === right[key].shortcut &&
    JSON.stringify(left[key].aliases) === JSON.stringify(right[key].aliases) &&
    JSON.stringify(left[key].sourceAliases) === JSON.stringify(right[key].sourceAliases) &&
    (key !== 'plugins' || (left.plugins.onlyLive === right.plugins.onlyLive && left.plugins.showDeepSeek === right.plugins.showDeepSeek)))
}

export const settingsRecordSchema = z.object({
  opencliPath: z.string(),
  profile: z.string(),
  /** Opaque OS-keyring entry IDs; changed only by connect/disconnect. */
  tokenAccounts: z.object({ deepseek: z.string().uuid().optional(), kimi: z.string().uuid().optional(), qwen: z.string().uuid().optional(), qianwen: z.string().uuid().optional(), doubao: z.string().uuid().optional() }).optional(),
  /** Empty keeps the original system-temporary-directory behavior. */
  cloudDriveDownloadDirectory: z.string().max(4096).default(''),
  detailConcurrency: z.number().int().min(1).max(8),
  autoSync: z.boolean().default(false),
  syncOnStartup: z.boolean().default(false),
  autoSyncMinutes: z.number().int().min(15).max(1440).default(60),
  historyMode: z.enum(['metadata-only', 'offline-mirror']).default('metadata-only'),
  /** Null keeps all web-chat history; old settings default to that upgrade-safe behavior. */
  syncHistoryDays: z.number().int().min(1).max(36500).nullable().default(null),
  enabledProviders: z.array(providerSchema).default(['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'kimi']),
  enabledAgents: z.array(localAgentSchema).default([...DEFAULT_ENABLED_AGENTS]),
  /** One optional additional transcript root per local Agent. */
  agentDirectories: z.partialRecord(localAgentSchema, z.string().max(4096)).optional(),
  /**
   * OpenList mount paths shown by the drive picker. Undefined preserves the
   * legacy behaviour (all enabled mounts); an explicit empty array means none.
   */
  enabledDriveMounts: z.array(z.string().startsWith('/')).optional(),
  /** Include the provider's thinking text in referenced web chats. Off by default: it is not the answer. */
  includeThinking: z.boolean().default(false),
  inputRenderMode: inputRenderModeSchema.default('pill'),
  // Optional keeps existing on-disk settings forward-compatible. The client
  // uses defaultPickerSettings() until the user saves the General section.
  picker: pickerSettingsSchema.optional(),
})
export type SettingsRecord = z.infer<typeof settingsRecordSchema>

/** Web-chat settings of a new installation: no web platform is on until the user connects one. */
export function defaultSettingsRecord(): SettingsRecord {
  return {
    opencliPath: 'opencli', profile: '', cloudDriveDownloadDirectory: '', detailConcurrency: 8,
    autoSync: false, syncOnStartup: false, autoSyncMinutes: 60, historyMode: 'metadata-only', syncHistoryDays: null,
    enabledProviders: [], enabledAgents: [...DEFAULT_ENABLED_AGENTS], includeThinking: false, inputRenderMode: 'pill',
  }
}

/** How far the first-run guide got. `none`: never opened. */
export const guideStateSchema = z.enum(['none', 'started', 'finished', 'skipped'])
export type GuideState = z.infer<typeof guideStateSchema>
export const onboardingStatusSchema = z.object({
  /** Nothing saved and no chat synced. Absent while stored data is still loading: ask again later. */
  fresh: z.boolean().optional(),
  guide: guideStateSchema,
})
export type OnboardingStatus = z.infer<typeof onboardingStatusSchema>
