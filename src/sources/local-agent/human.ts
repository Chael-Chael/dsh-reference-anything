/**
 * Which user messages of a local Agent session a person typed, read from the
 * session file's own structure. The vendored parser (upstream-synced, not
 * edited here) numbers every user-role message it keeps, including context the
 * tool injected; this module reads the file again, by field names only, and
 * says which of the parser's user messages are a person's.
 *
 * - **Codex rollout**: a person's input is announced by an `event_msg` entry
 *   whose `payload.type` is `user_message` (older logs; text in
 *   `payload.message`) or `item_completed` with `payload.item.type` equal to
 *   `UserMessage` (newer logs; text blocks in `payload.item.content`).
 *   Injected context (environment, instructions, open-page context) is only a
 *   `response_item` of role `user` with no such event.
 * - **Claude Code**: an entry with `type: "user"`, not `isMeta`, not
 *   `isCompactSummary`, not `isSidechain`, whose `message.content` is a string
 *   or an array without `tool_result` blocks (those are tool output).
 *
 * The parser's message and the file's entry are matched in order by whole text
 * equality (whitespace folded); that only pairs two views of the same record
 * and never reads the words for meaning. A parser message with no partner
 * (the parser rewrote it) is reported as not human: the safe side.
 *
 * Other adapters have no reliable signal here, so they report nothing and
 * their messages are never treated as a person's.
 *
 * @module dsh-reference-anything/sources/local-agent/human
 */

import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { normalize } from '../../coherence/address.ts'

type Entry = Record<string, unknown>
const isObject = (value: unknown): value is Entry => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Agents whose files carry a structural signal. */
export type HumanAgent = 'codex' | 'claude-code'

const textOfBlocks = (blocks: unknown): string => Array.isArray(blocks)
  ? blocks.flatMap(block => isObject(block) && block.type !== 'tool_result' && typeof block.text === 'string' ? [block.text] : []).join('\n') : ''

/** The text of a person's input in a Codex entry, or undefined when the entry is not one. */
export function codexHuman(entry: Entry): string | undefined {
  if (entry.type !== 'event_msg' || !isObject(entry.payload)) return undefined
  const payload = entry.payload
  if (payload.type === 'user_message') return typeof payload.message === 'string' ? payload.message : ''
  if (payload.type === 'item_completed' && isObject(payload.item) && payload.item.type === 'UserMessage') return textOfBlocks(payload.item.content)
  return undefined
}

/** The text of a person's prompt in a Claude Code entry, or undefined when the entry is not one. */
export function claudeHuman(entry: Entry): string | undefined {
  if (entry.type !== 'user' || entry.isMeta === true || entry.isCompactSummary === true || entry.isSidechain === true) return undefined
  const message = entry.message
  if (!isObject(message)) return undefined
  const content = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    if (content.some(block => isObject(block) && block.type === 'tool_result')) return undefined
    return textOfBlocks(content)
  }
  return undefined
}

/** Texts of a person's inputs, in file order, from lines of a session file. */
export function humanTextsOf(agent: HumanAgent, lines: Iterable<string>): string[] {
  const pick = agent === 'codex' ? codexHuman : claudeHuman
  const found: string[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    let entry: unknown
    try { entry = JSON.parse(line) } catch { continue }
    if (!isObject(entry)) continue
    const text = pick(entry)
    if (text !== undefined) found.push(text)
  }
  return found
}

/** Read the file's person inputs, streaming; the whole file is passed once. */
export async function humanTexts(path: string, agent: HumanAgent, signal?: AbortSignal): Promise<string[]> {
  const reader = createInterface({ input: createReadStream(path, { encoding: 'utf8', ...(signal ? { signal } : {}) }), crlfDelay: Infinity })
  const lines: string[] = []
  for await (const line of reader) lines.push(line)
  return humanTextsOf(agent, lines)
}

/**
 * For each user-role message of the parser (in order), whether it is one of
 * the file's person inputs. Both lists are chronological, so each input is
 * paired at most once, with the first message at or after the previous pairing
 * whose text equals it.
 * @param messages - the parser's messages; `role` and `text` only.
 */
export function markHuman<T extends { readonly role: string; readonly text: string; readonly checkpoint?: boolean }>(messages: readonly T[], inputs: readonly string[]): Array<T & { human: boolean }> {
  const wanted = inputs.map(normalize)
  let next = 0
  return messages.map(message => {
    if (message.role !== 'user' || message.checkpoint) return { ...message, human: false }
    const text = normalize(message.text)
    for (let index = next; index < wanted.length; index++) {
      if (wanted[index] === text) { next = index + 1; return { ...message, human: true } }
    }
    return { ...message, human: false }
  })
}
