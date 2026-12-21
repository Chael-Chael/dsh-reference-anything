// Read a DSH subagent tree back from its session logs (batch 6b). Pure functions on unpacked events, plus the
// small file lookups that find a child's log next to its root. Used by swarm.mjs (message conditions, chains,
// fan-out) and by run.mjs (the sub-agent a Fork-Merge reader may start).
//
// Layout (measured on DSH 0.2.x): the root session is `<bucket>/session-<uuid>/session.v4.jsonl.zstd`; every
// subagent has a sibling directory named by its raw child id, `<bucket>/<childId>/session.v4.jsonl.zstd`. The root
// log lists its children in `subagent/catalog` events; a child's `agent/inbox/spliced` and `user/message`
// events carry `source.kind === 'agent-message'` with the sender's session id (root: `session-<uuid>`).
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ZERO } from './analyze.mjs'
import { unpackSession } from './lib.mjs'

const LOG = 'session.v4.jsonl.zstd'
const textOf = content => (Array.isArray(content) ? content : []).flatMap(block => block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('')
const norm = text => String(text ?? '').replace(/\s+/gu, ' ').trim()

/** Log file of a session or subagent id (with or without the `session-` prefix), searched in every bucket. */
export function findSessionFile(profileDir, id) {
  const sessions = join(profileDir, 'sessions')
  if (!id || !existsSync(sessions)) return undefined
  for (const bucket of readdirSync(sessions)) {
    for (const name of [id, id.replace(/^session-/u, ''), `session-${id.replace(/^session-/u, '')}`]) {
      const file = join(sessions, bucket, name, LOG)
      if (existsSync(file)) return file
    }
  }
  return undefined
}
export const loadLog = file => unpackSession(readFileSync(file))

/** Children the root log records, in creation order: [{childId, name, label, mode, createdAt}]. */
export function childrenOf(events) {
  return events.filter(e => e.type === 'subagent/catalog').map(e => ({ childId: e.data.childId, name: e.data.name ?? null, label: e.data.label ?? null, mode: e.data.mode, createdAt: e.data.childCreatedAt }))
}

const usageRow = usage => ({ input: usage?.inputTokens ?? 0, output: usage?.outputTokens ?? 0, cacheRead: usage?.cacheReadTokens ?? 0, cacheWrite: usage?.cacheWriteTokens ?? 0 })
export const addUsage = (a, b) => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite })
/** Cache-miss tokens as the report counts them (input that was not read from the cache). */
export const missOf = usage => usage.input + usage.cacheWrite

/**
 * One agent's activity from its own log.
 * `turns[n]` has the request usage, requests and tool calls of turn n; `inbox` lists messages other agents sent it;
 * `sends` lists what it sent; `texts` its assistant text with the turn it came in.
 */
export function agentActivity(events) {
  const turns = new Map()
  const turn = n => { if (!turns.has(n)) turns.set(n, { turn: n, startedAt: null, endedAt: null, usage: { ...ZERO }, requests: 0, toolCalls: {}, errors: 0 }); return turns.get(n) }
  const inbox = [], sends = [], texts = [], reads = []
  let current = 0
  for (const e of events) {
    const d = e.data ?? {}
    switch (e.type) {
      case 'turn/start': current = d.turn; turn(current).startedAt = e.time; break
      case 'turn/end': turn(d.turn ?? current).endedAt = e.time; break
      case 'user/message': {
        const source = d.source ?? {}
        if (source.kind === 'agent-message') inbox.push({ seq: e.seq, time: e.time, turn: current, sender: source.senderSessionId, text: textOf(d.content) })
        break
      }
      case 'assistant/message': {
        const t = turn(d.turn ?? current)
        t.requests++
        t.usage = addUsage(t.usage, usageRow(d.usage))
        const content = d.message?.content ?? []
        const text = textOf(content.filter(b => b?.type === 'text'))
        if (text) texts.push({ seq: e.seq, time: e.time, turn: d.turn ?? current, text })
        break
      }
      case 'tool/call': {
        const t = turn(d.turn ?? current)
        t.toolCalls[d.name] = (t.toolCalls[d.name] ?? 0) + 1
        let args; try { args = JSON.parse(d.arguments) } catch { args = {} }
        if (d.name === 'send_message') sends.push({ seq: e.seq, time: e.time, turn: d.turn ?? current, to: args.agent, message: String(args.message ?? '') })
        if (d.name === 'read' || d.name === 'read_file' || d.name === 'reference') reads.push({ seq: e.seq, name: d.name })
        break
      }
      case 'tool/result': if (d.error !== undefined || d.message?.isError) turn(d.turn ?? current).errors++; break
      default: break
    }
  }
  const list = [...turns.values()].sort((a, b) => a.turn - b.turn)
  const sum = (from = 1) => list.filter(t => t.turn >= from).reduce((acc, t) => addUsage(acc, t.usage), { ...ZERO })
  const calls = (from = 1) => list.filter(t => t.turn >= from).reduce((acc, t) => { for (const [k, v] of Object.entries(t.toolCalls)) acc[k] = (acc[k] ?? 0) + v; return acc }, {})
  return { turns: list, inbox, sends, texts, reads, usage: sum(1), usageFrom: sum, callsFrom: calls, requestsFrom: (from = 1) => list.filter(t => t.turn >= from).reduce((n, t) => n + t.requests, 0) }
}

/** Which record of the root's own `send_message` / `subagent` calls matches this prompt (whitespace-insensitive). */
export const sameText = (a, b) => norm(a) === norm(b)
/** True when `sent` carries `wanted` (the relay may add a framing line before or after, never inside). */
export const carries = (sent, wanted) => norm(sent).includes(norm(wanted))

/**
 * Message-condition measurements for one source/reader pair.
 * @param {object} p
 * @param {object} p.source activity of the source agent; @param p.reader activity of the reader
 * @param {string} p.sourceId raw child id of the source; @param p.readerId of the reader
 * @param {string} p.question the exact question text the user asks the reader (marker for finding its message)
 * @param {string|undefined} p.newValue what the correction changes the answer to (analysis only)
 * @param {boolean} p.hasSourceTurn1 the source and reader first turn is the hand-off (turn 1)
 */
export function messageMetrics({ source, reader, sourceId, readerId, question, newValue }) {
  // The user's question comes from the root (sender `session-<uuid>`), never from a child.
  const asked = reader.inbox.find(m => m.sender?.startsWith('session-') && carries(m.text, question))
  const answer = asked ? reader.texts.filter(t => t.seq > asked.seq).at(-1) : undefined
  const fromSource = reader.inbox.filter(m => m.sender === sourceId)
  const before = answer ? fromSource.filter(m => m.seq < answer.seq) : []
  const carriesNew = m => !!newValue && m.text.toLowerCase().includes(String(newValue).toLowerCase())
  // Sends to `lead` are the source acknowledging its user; only messages to other agents are notifications.
  const sourceSent = source.sends.filter(s => s.turn >= 2 && s.to !== 'lead')
  const toReader = sourceSent.filter(s => s.to === 'reader' || s.to === readerId)
  const askedSource = reader.sends.filter(s => s.turn >= 2 && (s.to === 'source' || s.to === sourceId))
  const repliedToAsk = reader.inbox.filter(m => m.sender === sourceId && askedSource.length > 0 && m.seq > askedSource[0].seq)
  return {
    questionSeq: asked?.seq ?? null, answer: answer?.text ?? '',
    answerSeq: answer?.seq ?? null,
    // A message from the source reached the reader before it answered: the correction was delivered in time.
    delivered: before.length > 0,
    deliveredWithNewValue: before.some(carriesNew),
    deliveredBeforeQuestion: asked ? fromSource.some(m => m.seq < asked.seq) : false,
    messagesFromSource: fromSource.length,
    source: { turnsAfterCorrection: source.turns.filter(t => t.turn >= 2).length, requestsAfterCorrection: source.requestsFrom(2), sendsAfterCorrection: sourceSent.length, sendsToLead: source.sends.filter(s => s.turn >= 2 && s.to === 'lead').length, toReader: toReader.length,
      toolCallsAfterCorrection: source.callsFrom(2), usageAfterCorrection: source.usageFrom(2), usageTotal: source.usage },
    reader: { turns: reader.turns.length, extraTurns: Math.max(0, reader.turns.length - 2), requestsAfterHandoff: reader.requestsFrom(2), toolCallsAfterHandoff: reader.callsFrom(2), askedSource: askedSource.length, askReplies: repliedToAsk.length,
      usageAfterHandoff: reader.usageFrom(2), usageTotal: reader.usage },
  }
}

/**
 * Every sub-agent a session started, with its own cost and whether its result came back to the parent before the
 * parent's last answer ("merged"). `rootEvents` is the parent's log; children are found through its catalog.
 */
export function childReport(profileDir, rootEvents) {
  const parent = agentActivity(rootEvents)
  const lastParentText = parent.texts.at(-1)
  return childrenOf(rootEvents).map(child => {
    const file = findSessionFile(profileDir, child.childId)
    const activity = file ? agentActivity(loadLog(file)) : undefined
    const back = parent.inbox.filter(m => m.sender === child.childId)
    return {
      ...child, found: !!file,
      usage: activity?.usage ?? { ...ZERO }, requests: activity?.requestsFrom(1) ?? 0, turns: activity?.turns.length ?? 0, toolCalls: activity?.callsFrom(1) ?? {},
      finalText: activity?.texts.at(-1)?.text ?? '',
      messagesToParent: back.length,
      merged: back.length > 0 && !!lastParentText && back[0].seq < lastParentText.seq,
    }
  })
}
