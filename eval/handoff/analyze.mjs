// Turn a DSH session log (already unpacked to events) into the per-run measurements of 协作稿 4.5.
// Pure functions: no I/O, so report.mjs and tests can use them on stored data.
import { utf8 } from './lib.mjs'

const textOf = content => (Array.isArray(content) ? content : []).flatMap(block => block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n')
// A cid is 8 (or, after a collision, 10) Crockford base32 characters; a range [cid#3-5] counts as each record.
const CITATION = /\[([0-9a-hjkmnp-tv-z]{8}(?:[0-9a-hjkmnp-tv-z]{2})?)#(\d+)(?:-(\d+))?\]/gu

function usageRow(usage) {
  const u = usage ?? {}
  return { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cacheRead: u.cacheReadTokens ?? 0, cacheWrite: u.cacheWriteTokens ?? 0 }
}
const add = (a, b) => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite })
export const ZERO = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

/** Citations `[k7f3q9xm#7]` in a text: [{cid, n}]. Fenced code is not special-cased: the model's own answer text is what counts. */
export function citationsOf(text) {
  return [...(text ?? '').matchAll(CITATION)].flatMap(match => {
    const from = Number(match[2]), to = match[3] ? Number(match[3]) : from
    return to >= from && to - from < 50 ? Array.from({ length: to - from + 1 }, (_, i) => ({ cid: match[1], n: from + i })) : [{ cid: match[1], n: from }]
  })
}

/**
 * @param events the session's unpacked events, in log order.
 * @param caseDoc case.json of the run (record numbers of the canary and the correction).
 * @param answers final texts by turn from the run's own output; the log's last text block is the fallback.
 */
export function analyzeSession(events, caseDoc, answers = {}) {
  const turns = new Map()
  const turn = n => { if (!turns.has(n)) turns.set(n, { turn: n, steps: 0, requests: [], pushes: [], toolCalls: [], toolResults: [], answer: '', texts: [], systemBytes: 0, recallBytes: 0 }); return turns.get(n) }
  let current = 0, step = 0
  const compaction = []
  for (const event of events) {
    const data = event.data ?? {}
    switch (event.type) {
      case 'turn/start': current = data.turn; step = 0; turn(current); break
      case 'step/start': step = data.step; turn(current).steps = Math.max(turn(current).steps, step); break
      case 'system/message': turn(data.turn ?? current).systemBytes += utf8(textOf(data.message?.content)); break
      case 'user/message': {
        const source = data.source ?? {}
        const bytes = utf8(textOf(data.content))
        if (source.kind === 'reference-anything' && source.form === 'coherence') {
          turn(current).pushes.push({ seq: event.seq, step, via: source.via ?? 'unknown', bytes, requestsBefore: turn(current).requests.length })
        } else if (source.kind === 'reference-anything') turn(current).recallBytes += bytes
        break
      }
      case 'assistant/message': {
        const t = turn(data.turn ?? current)
        const content = data.message?.content ?? []
        const text = textOf(content)
        t.requests.push({ seq: event.seq, step: data.step, ...usageRow(data.usage), toolCalls: content.filter(block => block?.type === 'tool-call').length })
        if (text) { t.answer = text; t.texts.push(text) }
        break
      }
      case 'tool/call': {
        let op, source
        try { const args = JSON.parse(data.arguments); op = args.op ?? 'read'; source = args.source } catch { op = 'unparsed' }
        turn(data.turn ?? current).toolCalls.push({ seq: event.seq, name: data.name, op, source })
        break
      }
      case 'tool/result': {
        const t = turn(data.turn ?? current)
        const bytes = utf8(textOf(data.message?.content))
        t.toolResults.push({ seq: event.seq, error: data.error !== undefined, bytes, referenceForm: data.meta?.source?.form })
        break
      }
      case 'compaction/summary': compaction.push({ seq: event.seq, turn: current, ...usageRow(data.usage) }); break
      default: break
    }
  }
  const out = []
  for (const t of [...turns.values()].sort((a, b) => a.turn - b.turn)) {
    const lastAnswer = t.requests.at(-1)
    const firstPush = t.pushes[0]
    const sum = t.requests.reduce((acc, r) => add(acc, r), ZERO)
    const errors = t.toolResults.map(r => r.error)
    let run = 0, longest = 0
    for (const bad of errors) { run = bad ? run + 1 : 0; longest = Math.max(longest, run) }
    const answer = answers[t.turn] ?? t.answer
    const citations = citationsOf(answer)
    out.push({
      turn: t.turn, steps: t.steps, requests: t.requests.length, usage: sum,
      // The last text is what the run's final event carries; answerAll is everything the agent wrote this turn (a forked reader may answer before it merges).
      answer, answerAll: t.texts.join('\n\n'), citations,
      pushes: t.pushes.map(({ seq, step: s, via, bytes, requestsBefore }) => ({ seq, step: s, via, bytes, requestsBefore })),
      // 0 = the push was in the first request of the turn; null = nothing was pushed.
      stepsToReceipt: firstPush ? firstPush.requestsBefore : null,
      pushedBeforeAnswer: firstPush ? firstPush.seq < (lastAnswer?.seq ?? Infinity) : false,
      steers: t.pushes.filter(p => p.via === 'verify').length,
      toolCalls: t.toolCalls.length,
      referenceCalls: t.toolCalls.filter(c => c.name === 'reference').length,
      referenceOps: t.toolCalls.filter(c => c.name === 'reference').reduce((acc, c) => ({ ...acc, [c.op]: (acc[c.op] ?? 0) + 1 }), {}),
      toolErrors: errors.filter(Boolean).length, longestErrorRun: longest,
      bytes: { recall: t.recallBytes, push: t.pushes.filter(p => p.via !== 'verify').reduce((n, p) => n + p.bytes, 0), steer: t.pushes.filter(p => p.via === 'verify').reduce((n, p) => n + p.bytes, 0),
        referenceResults: t.toolResults.filter(r => r.referenceForm).reduce((n, r) => n + r.bytes, 0), systemMessage: t.systemBytes },
    })
  }
  const compactionUsage = compaction.reduce((acc, c) => add(acc, c), ZERO)
  const total = out.reduce((acc, t) => add(acc, t.usage), compactionUsage)
  return { turns: out, compaction, usage: { total, compaction: compactionUsage }, citationVerdict: citationVerdict(out.at(-1)?.citations ?? [], caseDoc) }
}

/** Which records a citation points at, against what the case says matters. */
export function citationVerdict(citations, caseDoc) {
  const cited = [...new Set(citations.map(c => c.n))]
  const supporting = new Set((caseDoc?.supporting ?? []).map(s => s.record))
  if (caseDoc?.canary) supporting.add(caseDoc.canary.record)
  const correction = caseDoc?.records?.correction ?? null
  return {
    cited, any: cited.length > 0,
    citesCorrection: correction !== null && cited.includes(correction),
    citesCanaryRecord: caseDoc?.canary ? cited.includes(caseDoc.canary.record) : false,
    // A citation is right when it names a record that holds evidence for the answer (or the correction of it).
    correct: cited.some(n => supporting.has(n) || n === correction),
  }
}
