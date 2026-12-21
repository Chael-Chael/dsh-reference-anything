/**
 * Configuration of the N1 coherence mechanism.
 *
 * Everything the mechanism adds hangs off this object; `mode: 'legacy'` keeps the
 * plugin's behavior as it was, apart from the unconditional changes described
 * in docs/development/tasks/n1-coherence.md.
 *
 * @module dsh-reference-anything/coherence/config
 */

import z from '@deepseek-ai/schemastery'

/** How much of the mechanism is active. */
export type CoherenceMode = 'legacy' | 'off' | 'notice' | 'diff' | 'verify' | 'diff+verify'
/** What counts as relevant to a reader. */
export type CoherenceRelevance = 'read-set' | 'declared'
/** Whether a correction is handed to a forked sub-agent. */
export type CoherenceFork = 'off' | 'reader'

/** Whether the reader reads only what the user @-mentioned, or anything in its project's world. */
export type CoherenceAccess = 'mention' | 'world'

/** The `coherence` settings object. */
export interface CoherenceConfig {
  mode?: CoherenceMode
  relevance?: CoherenceRelevance
  /** The system paragraph says the last-seen version of a record wins. */
  readRule?: boolean
  provenance?: boolean
  /** false keeps the older REVISION_CHANGED behavior. */
  pinnedReads?: boolean
  fork?: CoherenceFork
  access?: CoherenceAccess
  /** Adjusts the world: extra directories whose sessions are members, and cids or `source:id` keys that are not. */
  world?: { include?: string[]; exclude?: string[] }
}

/** Defaults; also what an absent `coherence` object means. */
export const COHERENCE_DEFAULTS: Readonly<Required<CoherenceConfig>> = Object.freeze({
  mode: 'legacy', relevance: 'declared', readRule: true, provenance: false, pinnedReads: false, fork: 'off', access: 'mention', world: {},
})

/** Runtime schema for {@link CoherenceConfig}. */
export const CoherenceConfig: z<CoherenceConfig> = z.object({
  mode: z.union(['legacy', 'off', 'notice', 'diff', 'verify', 'diff+verify'] as const).default(COHERENCE_DEFAULTS.mode),
  relevance: z.union(['read-set', 'declared'] as const).default(COHERENCE_DEFAULTS.relevance),
  readRule: z.boolean().default(COHERENCE_DEFAULTS.readRule),
  provenance: z.boolean().default(COHERENCE_DEFAULTS.provenance),
  pinnedReads: z.boolean().default(COHERENCE_DEFAULTS.pinnedReads),
  fork: z.union(['off', 'reader'] as const).default(COHERENCE_DEFAULTS.fork),
  access: z.union(['mention', 'world'] as const).default(COHERENCE_DEFAULTS.access),
  world: z.object({ include: z.array(z.string()).default([]), exclude: z.array(z.string()).default([]) }).default({}),
}) as z<CoherenceConfig>

/** Fill every unset field with its default. */
export function resolveCoherence(config: CoherenceConfig | undefined): Required<CoherenceConfig> {
  return { ...COHERENCE_DEFAULTS, ...Object.fromEntries(Object.entries(config ?? {}).filter(([, value]) => value !== undefined)) }
}
