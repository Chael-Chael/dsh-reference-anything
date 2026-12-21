// Offline measurements: no model calls, numbers only.
//
//   node eval/handoff/offline.mjs [--concord PATH] [--out FILE] [--only push,fp,preview] [--max-claude 150]
//
//  push     bytes of the plugin's own diff rendering (lib/coherence/render.js) over all 106 Concord patches, against the
//           numbers N1_实验实施 3.6 reports (median 125 / p90 250 / max 559 / 8 over 300).
//  fp       structural false positives: the reader has read all 10 documents of a question; how many of the 47 unrelated
//           patches does the read-set rule flag, and how many does the declared rule flag when the reader cites only the
//           records that hold the gold supporting sentences.
//  preview  rate-distortion of three preview choices (newest only; people's words + newest; the shipped three-part)
//           over real local sessions in ~/.codex/sessions and ~/.claude/projects, read-only. x = bytes, y = share of the
//           people's records kept in full.
// Needs a build (lib/). Session text is read but never printed or written.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEFAULTS, REPO, isMain, median, parseArgs, quantile, readJson, utf8, writeJson } from './lib.mjs'

const lib = async name => import(pathToFileURL(join(REPO, 'lib', name)).href)

// --- push bytes --------------------------------------------------------------------------------------------------

export async function pushBytes(concord) {
  const { renderRecordDiff, renderDiff, eventBlock, eventHeader, deltaFields, diffNext, PUSH_CAP_BYTES } = await lib('coherence/render.js')
  const tasks = readJson(join(concord, 'bench', 'patch_candidate_augmented.json')).tasks
  const rows = []
  for (const task of tasks) for (const patch of task.patches) {
    // The reader holds the mutated sentence (old value); the correction restores the original.
    const delta = { n: 7, role: 'assistant', kind: 'changed', before: patch.mutated_text, after: patch.original_text, fromVersion: 20, toVersion: 21 }
    // The push as the plugin renders it (src/coherence/deliver.ts): an update event with the diff, or, over the cap, the header and a diff call.
    const cid = 'k7f3q9xm', context = { cid, fromVersion: 20, toVersion: 21 }
    const block = renderRecordDiff(delta)
    const full = eventBlock(eventHeader({ type: 'update', cid, from: 20, to: 21, complete: true, ...deltaFields([delta]) }), renderDiff([delta], context))
    const withinCap = utf8(full) <= PUSH_CAP_BYTES
    const push = withinCap ? full : eventBlock(eventHeader({ type: 'update', cid, from: 20, to: 21, complete: false, ...deltaFields([delta]), next: diffNext(cid, 20, 21) }))
    rows.push({ role: patch.role, diffBytes: utf8(block), pushBytes: utf8(push), withinCap,
      headerBytes: utf8(full) - utf8(block), wholeBytes: utf8(`- ${patch.mutated_text.trim()}\n+ ${patch.original_text.trim()}`) })
  }
  const stat = (items, key) => ({ n: items.length, median: median(items.map(r => r[key])), p90: quantile(items.map(r => r[key]), 0.9), max: Math.max(...items.map(r => r[key])), over300: items.filter(r => r[key] > 300).length, over600: items.filter(r => r[key] > PUSH_CAP_BYTES).length })
  const answer = rows.filter(r => r.role === 'answer_bearing')
  return {
    patches: rows.length, capBytes: PUSH_CAP_BYTES,
    diffBlock: { all: stat(rows, 'diffBytes'), answerBearing: stat(answer, 'diffBytes') },
    fullPush: { all: stat(rows, 'pushBytes'), answerBearing: stat(answer, 'pushBytes'), pushesFallingBackToCall: rows.filter(r => !r.withinCap).length },
    headerBytesMedian: median(rows.map(r => r.headerBytes)),
    reference: { source: 'N1_实验实施 3.6', all: { median: 125, p90: 250, max: 559, over300: 8 }, note: 'the reference counts the two header lines (~58 bytes) plus the shorter of word-level hunks and the whole-sentence pair' },
  }
}

// --- structural false positives ----------------------------------------------------------------------------------

export function falsePositives(concord) {
  const pioneer = readJson(join(concord, 'bench', 'pioneer_augmented.json')).hotpotqa
  const tasks = readJson(join(concord, 'bench', 'patch_candidate_augmented.json')).tasks
  const tally = () => ({ patches: 0, flagged: 0 })
  const out = { readSet: { unrelated: tally(), relevant: tally() }, declaredByRecord: { unrelated: tally(), relevant: tally() }, declaredBySentence: { unrelated: tally(), relevant: tally() } }
  const missed = []
  for (const task of tasks) {
    const q = pioneer.find(item => item.id === task.id)
    const supportingDocs = new Set(q.supporting_facts.map(f => f.title))
    const supportingSentences = new Set(q.supporting_facts.map(f => `${f.title}\u0000${f.sent_id}`))
    for (const patch of task.patches) {
      const kind = patch.role === 'distractor' ? 'unrelated' : 'relevant'
      // Read-set: the reader read every document (they all fit the preview), so every changed record is in its read set.
      const flags = { readSet: true, declaredByRecord: supportingDocs.has(patch.source_title), declaredBySentence: supportingSentences.has(`${patch.source_title}\u0000${patch.span.sent_id}`) }
      for (const [rule, flagged] of Object.entries(flags)) { out[rule][kind].patches++; if (flagged) out[rule][kind].flagged++ }
      if (kind === 'relevant' && !flags.declaredByRecord) missed.push(patch.evidence_id)
    }
  }
  const rate = t => t.patches ? t.flagged / t.patches : null
  for (const rule of Object.values(out)) { rule.unrelated.falsePositiveRate = rate(rule.unrelated); rule.relevant.recall = rate(rule.relevant) }
  return { ...out, relevantMissedByRecordRule: missed, note: 'unrelated = 47 distractor patches; relevant = the other 59 (answer-bearing 48, bridge 10, supporting 1). Declared rule: the reader cites only the records holding the gold supporting sentences (one record per document, as build-cases.mjs lays them out; "BySentence" is the idealised sentence-level citation).' }
}

// --- preview rate-distortion -------------------------------------------------------------------------------------

const BUDGETS = [1024, 2048, 4096, 8192, 16384, 32768]

function jsonBytes(preview) { return utf8(JSON.stringify(preview)) }
/** The fields every preview carries, so the two simple candidates pay the same fixed cost as the shipped one. */
const envelope = (total, content, shown = true) => ({ source: 'local', id: 'x', title: 't', total, content, ...shown ? { shown: `第 1 到 ${total} 条，共 ${total} 条` } : {} })

/** The record shape every candidate renders into, so their byte counts are comparable. */
const asRecord = (items, index) => ({ n: index + 1, ...items[index].role ? { role: items[index].role } : {}, text: items[index].text })

function newestOnly(items, budget) {
  const picked = []
  let preview = envelope(items.length, [])
  for (let index = items.length - 1; index >= 0; index--) {
    const next = envelope(items.length, [asRecord(items, index), ...preview.content])
    if (jsonBytes(next) > budget) break
    preview = next; picked.push(index)
  }
  return { preview, kept: new Set(picked) }
}

function humanPlusNewest(items, budget, humans) {
  const half = []
  let used = jsonBytes(envelope(items.length, []))
  for (let k = humans.length - 1; k >= 0; k--) { const size = jsonBytes(asRecord(items, humans[k])) + 1; if (used + size > budget / 2) break; used += size; half.push(humans[k]) }
  const kept = new Set(half)
  for (let index = items.length - 1; index >= 0; index--) { if (kept.has(index)) continue; const size = jsonBytes(asRecord(items, index)) + 1; if (used + size > budget) break; used += size; kept.add(index) }
  const content = [...kept].sort((a, b) => a - b).map(index => asRecord(items, index))
  return { preview: envelope(items.length, content), kept }
}

function threePart(items, budget, buildPreview) {
  const preview = buildPreview({ source: 'local', id: 'x', title: 't', items, marked: new Set(), budget, measure: jsonBytes, tooSmall: () => { throw new Error('too small') } })
  return { preview, kept: new Set(preview.content.map(item => item.n - 1)), directory: preview.directory?.length ?? 0 }
}

async function loadSessions(maxClaude) {
  const human = await lib('sources/local-agent/human.js')
  const reader = await lib('local-conversation-reader.js')
  const walk = (dir, depth, out = []) => {
    if (!existsSync(dir)) return out
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { if (depth > 0 && entry.name !== 'subagents') walk(path, depth - 1, out) } else if (path.endsWith('.jsonl')) out.push(path)
    }
    return out
  }
  const newest = files => files.map(path => ({ path, mtime: statSync(path).mtimeMs, size: statSync(path).size })).sort((a, b) => b.mtime - a.mtime)
  const codex = newest(walk(join(homedir(), '.codex', 'sessions'), 4))
  const claude = newest(walk(join(homedir(), '.claude', 'projects'), 1)).slice(0, maxClaude)
  const sessions = [], skipped = { tooLarge: 0, unreadable: 0, tiny: 0 }
  let partial = 0
  for (const [agent, format, files] of [['codex', 'codex', codex], ['claude-code', 'claude', claude]]) {
    for (const file of files) {
      if (file.size > 40e6) { skipped.tooLarge++; continue }
      try {
        const doc = await reader.readLocalConversation({ format, path: file.path, sessionId: basename(file.path, '.jsonl'), limit: 100, detail: 'full', structured: true })
        if (doc.partial) partial++ // the plugin previews partial documents too, with a notice
        const inputs = await human.humanTexts(file.path, agent)
        const marked = human.markHuman(doc.messages, inputs)
        const items = marked.map(m => ({ role: m.checkpoint ? 'summary' : m.role, text: m.text, human: m.human }))
        if (items.length < 4) { skipped.tiny++; continue }
        sessions.push({ agent, items })
      } catch { skipped.unreadable++ }
    }
  }
  return { sessions, skipped, partial }
}

export async function previewCurves(maxClaude) {
  const { buildPreview } = await lib('preview.js')
  const { sessions, skipped, partial } = await loadSessions(maxClaude)
  const results = []
  for (const budget of BUDGETS) {
    const strategies = { 'newest-only': [], 'human+newest': [], 'three-part': [] }
    let considered = 0
    for (const session of sessions) {
      const { items } = session
      const humans = items.flatMap((item, index) => item.human ? [index] : [])
      if (!humans.length) continue
      const whole = jsonBytes(envelope(items.length, items.map((_, index) => asRecord(items, index))))
      if (whole <= budget) continue // everything fits: the choice does not matter
      considered++
      const run = { 'newest-only': () => newestOnly(items, budget), 'human+newest': () => humanPlusNewest(items, budget, humans), 'three-part': () => threePart(items, budget, buildPreview) }
      for (const [name, fn] of Object.entries(run)) {
        const { preview, kept, directory } = fn()
        const people = humans.filter(index => kept.has(index)).length / humans.length
        strategies[name].push({ bytes: jsonBytes(preview), people, newestKept: kept.size / items.length, directory: directory ?? 0, partialRecords: preview.content.filter(c => c.offset !== undefined).length })
      }
    }
    const sum = rows => ({ sessions: rows.length, overBudget: rows.filter(r => r.bytes > budget).length, maxBytes: Math.max(0, ...rows.map(r => r.bytes)), meanBytes: Math.round(rows.reduce((n, r) => n + r.bytes, 0) / (rows.length || 1)), peopleKeptMean: +(rows.reduce((n, r) => n + r.people, 0) / (rows.length || 1)).toFixed(3),
      peopleKeptMedian: median(rows.map(r => r.people)), allPeopleKept: rows.filter(r => r.people === 1).length, recordsKeptMean: +(rows.reduce((n, r) => n + r.newestKept, 0) / (rows.length || 1)).toFixed(3),
      directoryLinesMean: +(rows.reduce((n, r) => n + r.directory, 0) / (rows.length || 1)).toFixed(1) })
    results.push({ budget, sessionsLongerThanBudget: considered, ...Object.fromEntries(Object.entries(strategies).map(([name, rows]) => [name, sum(rows)])) })
  }
  return { sessionsRead: sessions.length, byAgent: { codex: sessions.filter(s => s.agent === 'codex').length, claudeCode: sessions.filter(s => s.agent === 'claude-code').length }, skipped, partialDocumentsIncluded: partial, measure: 'bytes of JSON.stringify of the preview object; all three carry the same envelope (source, id, title, total, shown)', budgets: results }
}

// --- main --------------------------------------------------------------------------------------------------------

async function main(argv) {
  const { flags } = parseArgs(argv)
  const concord = resolve(String(flags.concord ?? DEFAULTS.concord))
  const only = flags.only ? String(flags.only).split(',') : ['push', 'fp', 'preview']
  const out = { generatedAt: new Date().toISOString() }
  if (only.includes('push')) out.push = await pushBytes(concord)
  if (only.includes('fp')) out.falsePositives = falsePositives(concord)
  if (only.includes('preview')) out.preview = await previewCurves(Number(flags['max-claude'] ?? 150))
  const file = resolve(String(flags.out ?? join(DEFAULTS.runs, 'offline-results.json')))
  writeJson(file, out)
  console.log(JSON.stringify(out, null, 2))
  console.error(`wrote ${file}`)
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1) })
