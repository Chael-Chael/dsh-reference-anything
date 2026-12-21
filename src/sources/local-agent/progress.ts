/**
 * Whether the latest turn of a local Agent session is still running, read from
 * the end of its JSONL file on this side. The vendored parser drops the turn
 * boundary events, so this looks at them directly, by field names only:
 *
 * - Codex rollout: `event_msg` entries whose `payload.type` is `task_started`
 *   (a turn opened), `task_complete` or `turn_aborted` (it closed). The latest
 *   of the three decides.
 * - Claude Code: the latest top-level `user` or `assistant` entry (sidechains
 *   and `isMeta` entries skipped). A `user` entry (a prompt or a tool result) means the model owes a
 *   reply; an `assistant` entry means a turn only when its `message.stop_reason`
 *   is `tool_use` or missing (a tool call is pending or the stream is cut).
 *
 * Message text is never inspected. Only the tail of the file is read, so the
 * cost does not grow with the session. A file untouched for longer than
 * {@link STALE_MS} is treated as finished: a session whose process died would
 * otherwise look busy forever.
 *
 * @module dsh-reference-anything/sources/local-agent/progress
 */

import { open, stat } from 'node:fs/promises'

/** Bytes read from the end first; grows while no deciding entry is found. */
const TAIL_START = 64 * 1024
/** Largest tail examined; a longer single entry means "unknown", read as finished. */
const TAIL_MAX = 4 * 1024 * 1024
/** A file this long untouched is not in progress. */
export const STALE_MS = 30 * 60 * 1000

/** Agents whose files this module understands. */
export type ProgressAgent = 'codex' | 'claude-code'

/** `true` while the newest turn has not closed; `false` when closed, unknown or stale. */
export type Verdict = boolean

type Entry = Record<string, unknown>
const isObject = (value: unknown): value is Entry => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Verdict for Codex from the parsed entries of the tail, oldest first; undefined when none decides. */
export function codexVerdict(entries: readonly unknown[]): Verdict | undefined {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (!isObject(entry) || entry.type !== 'event_msg' || !isObject(entry.payload)) continue
    const kind = entry.payload.type
    if (kind === 'task_started') return true
    if (kind === 'task_complete' || kind === 'turn_aborted') return false
  }
  return undefined
}

/** Verdict for Claude Code from the parsed entries of the tail, oldest first; undefined when none decides. */
export function claudeVerdict(entries: readonly unknown[]): Verdict | undefined {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (!isObject(entry) || (entry.type !== 'user' && entry.type !== 'assistant') || entry.isSidechain === true) continue
    if (entry.type === 'user') { if (entry.isMeta === true) continue; return true }
    const message = isObject(entry.message) ? entry.message : {}
    const reason = message.stop_reason
    return reason === undefined || reason === null || reason === 'tool_use'
  }
  return undefined
}

/** Parse the complete JSON lines of a tail; the first line is dropped when the tail starts mid-line. */
function linesOf(text: string, cut: boolean): unknown[] {
  const lines = text.split('\n')
  if (cut) lines.shift()
  const entries: unknown[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    try { entries.push(JSON.parse(line)) } catch { /* a line still being written */ }
  }
  return entries
}

/**
 * Whether the newest turn of the session file is still running.
 * @param path - the session JSONL.
 * @param agent - which format it is in.
 * @param now - the clock, for tests.
 */
export async function turnInProgress(path: string, agent: ProgressAgent, now: number = Date.now()): Promise<Verdict> {
  const stats = await stat(path)
  if (!stats.isFile() || now - stats.mtimeMs > STALE_MS) return false
  const handle = await open(path, 'r')
  try {
    for (let size = TAIL_START; ; size *= 4) {
      const length = Math.min(size, stats.size, TAIL_MAX)
      const buffer = Buffer.alloc(length)
      await handle.read(buffer, 0, length, stats.size - length)
      const entries = linesOf(buffer.toString('utf8'), length < stats.size)
      const verdict = (agent === 'codex' ? codexVerdict : claudeVerdict)(entries)
      if (verdict !== undefined) return verdict
      if (length >= stats.size || length >= TAIL_MAX) return false
    }
  } finally { await handle.close() }
}
