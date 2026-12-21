/**
 * Compaction as a rebase: DSH's basic compaction engine with only `summarize()`
 * rewritten (see `coherence/rebase.ts` for what it does).
 *
 * The engine subclasses the host's own `BasicCompactionEngine`, so triggers,
 * retention, replay, the token meter and the durable commit are the host's.
 * To use it, a profile disables the host's engine and mounts this one in its
 * place (one compaction service per context):
 *
 *     - id: compaction-basic
 *       disabled: true
 *     - insert:
 *         - id: reference-compaction
 *           name: 'dsh-reference-anything/compaction'
 *
 * The package is imported by name and not added to `dependencies`: it ships with
 * the host (a dependency of its base bundle) and a second copy would be a second
 * class, which the host's service registry would not accept. With
 * `coherence.mode: off` the engine behaves exactly as the host's.
 *
 * @module dsh-reference-anything/compaction
 */

import { BasicCompactionEngine, type BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import type { Context } from '@deepseek-ai/cordis'
import { planRebase, summarizeWithPlan, type PlanAgent } from './coherence/rebase.ts'
import type {} from './index.ts'

type Input = { readonly messages: readonly unknown[]; readonly tools?: readonly unknown[] }

/** The host's basic engine, re-basing the reader's references at every compaction. */
export default class ReferenceCompactionEngine extends BasicCompactionEngine {
  static override inject = [...BasicCompactionEngine.inject, 'references']

  constructor(ctx: Context, config: BasicCompactionConfig = {}) {
    super(ctx, config)
  }

  /**
   * The host's summary, with the references brought up to date around it. Only this step differs: the replayed
   * prefix (system prompt, tools, old messages) is passed on byte for byte, the effective values are appended at its
   * end, and the model is the session's own.
   */
  protected override async summarize(input: Input, agent: unknown, signal?: AbortSignal) {
    const references = this.ctx.references
    const base = (value: Input) => super.summarize(value, agent, signal)
    if (references.coherence.mode === 'off' || references.coherence.mode === 'legacy') return base(input)
    let plan
    try {
      plan = await planRebase(references, agent as unknown as PlanAgent, input.messages, signal ?? new AbortController().signal, { provenance: references.coherence.provenance })
    } catch (error) {
      signal?.throwIfAborted()
      this.ctx.logger.warn(`reference rebase skipped: ${(error as Error).message}`)
      return base(input)
    }
    return summarizeWithPlan(plan, input, base)
  }
}
