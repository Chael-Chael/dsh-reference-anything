/**
 * The Agents a deployment may name in its config, and where each keeps its
 * history. Finding and parsing the conversations is the bundled scanner's job;
 * these locations add to its own, and are part of what a read may open.
 *
 * @module dsh-reference-anything/local-agent/registry
 */

import { isAbsoluteLocalPath, joinLocalPath, normalizeLocalPath } from './path.ts'

/** Every Agent `agents` and `extraRoots` accept, in menu order. */
export const AGENT_KINDS = [
  'claude-code', 'codex', 'cursor', 'qoder', 'reasonix', 'openclaw', 'kimi', 'grokbuild', 'hermes', 'gemini-cli', 'pi',
  'opencode', 'mimocode', 'zcode',
] as const
export type AgentKind = typeof AGENT_KINDS[number]

/** One configured directory, tagged with the Agent that writes into it. */
export interface ScanRoot {
  readonly kind: AgentKind
  readonly path: string
}

/** Default locations under the home directory, one path segment per item. */
const DEFAULT_ROOTS: Readonly<Record<AgentKind, readonly (readonly string[])[]>> = {
  'claude-code': [['.claude', 'projects']],
  codex: [['.codex', 'sessions']],
  cursor: [['.cursor', 'projects']],
  qoder: [['.qoder', 'projects']],
  reasonix: [['.reasonix', 'sessions']],
  openclaw: [['.openclaw', 'agents']],
  kimi: [['.kimi', 'sessions'], ['.kimi-code', 'sessions']],
  grokbuild: [['.grok', 'sessions'], ['.grok', 'archived_sessions']],
  hermes: [['.hermes', 'sessions']],
  'gemini-cli': [['.gemini', 'history']],
  pi: [['.pi', 'agent', 'sessions']],
  opencode: [['.local', 'share', 'opencode']],
  mimocode: [['.local', 'share', 'mimocode']],
  zcode: [['.zcode', 'cli', 'db']],
}

/** Agents that keep many conversations in one SQLite database. */
const QUERY_KINDS: ReadonlySet<string> = new Set<AgentKind>(['opencode', 'mimocode', 'zcode'])

/** The Agent an extra root is assumed to belong to when its entry does not say. */
export const DEFAULT_AGENT_KIND: AgentKind = 'claude-code'

/**
 * Whether a string names an Agent the config accepts.
 * @param kind - the candidate name, from config or settings.
 */
export function isAgentKind(kind: string): kind is AgentKind {
  return Object.hasOwn(DEFAULT_ROOTS, kind)
}

/** Whether an Agent keeps its conversations in a database, so a path alone names none of them. */
export function isQueryKind(kind: string): boolean {
  return QUERY_KINDS.has(kind)
}

/**
 * The directories an Agent writes to by default.
 * @param kind - an Agent name.
 * @param home - the user's home directory.
 * @returns absolute paths; empty for an Agent this table does not know.
 */
export function defaultAgentRoots(kind: string, home: string): string[] {
  return isAgentKind(kind) ? DEFAULT_ROOTS[kind].map(segments => joinLocalPath(home, ...segments)) : []
}

/**
 * Resolve a configured root to an absolute path.
 *
 * Roots are written as portable `~/`-prefixed strings rather than absolute
 * ones so a profile can be shared between machines and users. Expansion is
 * plain string work on purpose: an external plugin overlay is not permitted to
 * evaluate code, so a root must never need any.
 * @param root - a configured root, `~`-relative or absolute.
 * @param home - the user's home directory.
 * @returns the absolute path, or undefined when the root is empty or relative.
 */
export function expandRoot(root: string, home: string): string | undefined {
  const trimmed = root.trim()
  if (trimmed === '') return undefined
  if (trimmed === '~') return home
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return normalizeLocalPath(joinLocalPath(home, trimmed.slice(2)))
  // A relative root would resolve against whatever directory the harness
  // happened to launch in, which is not a boundary anyone chose.
  return isAbsoluteLocalPath(trimmed) ? normalizeLocalPath(trimmed) : undefined
}
