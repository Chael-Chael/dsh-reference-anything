/**
 * The part of the host's basic compaction engine this package subclasses.
 *
 * Declared here, not imported from the host's typings: the engine ships inside
 * the host package, whose own copies of the agent, session and LLM packages are
 * not the ones this repository type-checks against, so their types would not
 * match (the classes have private members). `summarize` is the one hook the
 * host documents for subclasses; its argument and result shapes are kept
 * structural and loose.
 */
declare module '@deepseek-ai/dsh-compaction-basic' {
  export interface BasicCompactionConfig { readonly [key: string]: unknown }
  export class BasicCompactionEngine {
    static inject: string[]
    static Config: unknown
    protected readonly ctx: import('@deepseek-ai/cordis').Context
    constructor(ctx: import('@deepseek-ai/cordis').Context, config?: BasicCompactionConfig)
    protected summarize(input: { readonly messages: readonly unknown[]; readonly tools?: readonly unknown[] }, agent: unknown, signal?: AbortSignal): Promise<{
      summary: import('@deepseek-ai/dsh-llm').ContentBlock[]; rawOutput?: import('@deepseek-ai/dsh-llm').ContentBlock[]; llmStreamCall?: true
      provider: string; model: string; maxTokens?: number; usage?: unknown
    }>
  }
  const engine: typeof BasicCompactionEngine
  export default engine
}
