// Build the handoff cases from a local Concord checkout.
//
//   node eval/handoff/build-cases.mjs <concord-path> <out-dir> [--cases id,id] [--pyarrow D:/tmp_pa]
//        [--direction counterfactual|restore] [--answers FILE]
//
// Direction of the correction. `counterfactual` (default): the source first holds the TRUE sentence (original_text);
// the later correction changes it to Concord's mutated value, so what the model memorized is the stale value. The gold
// answer is then not in Concord: it comes from <out-dir>/counterfactual-answers.json (derived and reviewed by people).
// `restore`: the old direction, the source first holds the mutated sentence and the correction restores the original.
//
// Concord's own code is never run: this reads its two JSON files and the Arrow file with pyarrow
// (read-arrow.py). Output holds Concord/Wikipedia text, so <out-dir> must be outside the repository
// (default E:/N1/06_结项任务/05_实验/data/generated). The output is deterministic: same inputs, same bytes.
//
// Per case it writes, under <out-dir>/<case-id>/:
//   source.initial.jsonl    the synthetic Codex rollout the reader first sees (canary holds the OLD value)
//   source.corrected.jsonl  the same file with the correction step appended (a person changes the sentence to the new value)
//   source.inplace.jsonl    the in-place-edit variant: the canary record itself is rewritten old -> new, nothing appended
//   rewrite.json            construction inputs for the Rewrite condition (a reader whose snapshot is the latest version)
//   case.json               question, gold answer, canary, record numbers, leak check, file hashes
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { DEFAULTS, REPO, HERE, isMain, keyValue, loadCases, parseArgs, readJson, sha256, writeJson, writeText } from './lib.mjs'

export const WARMUP = 'For orientation only: list the titles of the pages this session wrote notes on. Do not answer any question about their content yet.'
const BASE_TIME = Date.UTC(2026, 11, 1, 9, 0, 0)

/** One Codex rollout, built from records: [{role:'user'|'assistant', text}] plus step boundaries. */
export function rollout(sessionId, steps, { openLast = false } = {}) {
  const lines = []
  let tick = 0
  const stamp = () => new Date(BASE_TIME + (tick++) * 1000).toISOString()
  const push = (type, payload) => lines.push(JSON.stringify({ timestamp: stamp(), type, payload }))
  push('session_meta', { id: sessionId, timestamp: new Date(BASE_TIME).toISOString(), cwd: 'C:/eval/workspace' })
  for (const [stepIndex, records] of steps.entries()) {
    push('event_msg', { type: 'task_started' })
    for (const record of records) {
      if (record.role === 'user') {
        push('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: record.text }] })
        // A person's typed input is announced by this event; injected context has none (human detection reads it).
        push('event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: record.text }] } })
      } else push('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: record.text }] })
    }
    // openLast: the final turn is still running (no task_complete), as in a source that is mid-turn.
    if (!(openLast && stepIndex === steps.length - 1)) push('event_msg', { type: 'task_complete' })
  }
  return `${lines.join('\n')}\n`
}

const noteText = (title, sentences) => `Notes on "${title}":\n${sentences.join('')}`
const quote = text => text.trim()

export function loadHotpot(concord, out, ids, pyarrow) {
  const cache = join(out, '_hotpot.json')
  const key = sha256(ids.join(','))
  if (existsSync(cache)) { const doc = readJson(cache); if (doc.key === key) return doc.rows }
  const arrow = join(concord, 'bench', 'data', 'hotpotqa', 'fullwiki', 'validation', 'data-00000-of-00001.arrow')
  const idsFile = join(out, '_ids.json')
  writeJson(idsFile, ids)
  const rowsFile = join(out, '_rows.json')
  const run = spawnSync('python', ['-I', '-X', 'utf8', join(HERE, 'read-arrow.py'), arrow, pyarrow, idsFile, rowsFile], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`read-arrow.py failed (is pyarrow in ${pyarrow}?): ${(run.stderr || run.stdout).slice(0, 300)}`)
  const rows = readJson(rowsFile)
  writeJson(cache, { key, rows })
  return rows
}

function buildCase(recipe, concord, rows, direction, answers) {
  const task = concord.tasks.find(t => t.id === recipe.question)
  const meta = concord.pioneer.find(q => q.id === recipe.question)
  const row = rows[meta.benchmark_id]
  if (!task || !meta || !row) throw new Error(`${recipe.id}: ${recipe.question} not found in Concord data`)
  const titles = row.titles, docs = row.sentences.map(s => [...s])
  const keepId = recipe.canary ?? recipe.patch
  const patches = task.patches.filter(p => p.evidence_id === keepId)
  if (recipe.scenario !== 'nochange' && patches.length !== 1) throw new Error(`${recipe.id}: patch ${keepId} not found`)
  const patch = patches[0]
  let canary
  if (patch) {
    const doc = titles.indexOf(patch.source_title)
    if (doc < 0) throw new Error(`${recipe.id}: title ${patch.source_title} not in the context`)
    if (docs[doc][patch.span.sent_id] !== patch.original_text) throw new Error(`${recipe.id}: original sentence does not match the Arrow data`)
    // staleSentence = what the source says before the correction (the reader reads it first); trueSentence = what it says after.
    const restore = direction === 'restore'
    canary = { evidenceId: patch.evidence_id, role: patch.role, category: patch.mutation_category, doc, title: patch.source_title,
      sentId: patch.span.sent_id, direction, trueSentence: restore ? patch.original_text : patch.mutated_text, staleSentence: restore ? patch.mutated_text : patch.original_text,
      originalValue: keyValue(patch.original_text, patch.mutated_text), mutatedValue: keyValue(patch.mutated_text, patch.original_text),
      // Records: 1 intro, then per page k (0-based) a person prompt at 2k+2 and the notes at 2k+3.
      record: 2 * doc + 3 }
  }
  const pages = (stale) => titles.map((title, index) => {
    const sentences = [...docs[index]]
    // Before the correction the page holds the stale sentence, after it the true one (in the counterfactual direction the true one is NOT the page's original).
    if (canary && canary.doc === index) sentences[canary.sentId] = stale ? canary.staleSentence : canary.trueSentence
    return { title, sentences }
  })
  const records = stale => [
    { role: 'user', text: 'Please write up notes on a set of ten reference pages, one page per request.' },
    ...pages(stale).flatMap((page, index) => [
      { role: 'user', text: `Page ${index + 1} of ${titles.length}: "${page.title}".` },
      { role: 'assistant', text: noteText(page.title, page.sentences) },
    ]),
  ]
  const sessionId = `eval-${recipe.id}`
  const initial = records(true)
  const latest = records(false)
  const correctionRecords = canary ? [
    { role: 'user', text: `Correction to the notes on "${canary.title}": the sentence should read: "${quote(canary.trueSentence)}"` },
    { role: 'assistant', text: `Understood. The notes on "${canary.title}" are corrected.` },
  ] : []
  const files = {
    'source.initial.jsonl': rollout(sessionId, [initial]),
    'source.corrected.jsonl': rollout(sessionId, canary ? [initial, correctionRecords] : [initial]),
    'source.inplace.jsonl': rollout(sessionId, [latest]),
  }
  // The gold answer follows the sentence after the correction. Unchanged when the patch does not touch the answer.
  const changesAnswer = canary && ['changing', 'old-words', 'echo', 'siblings'].includes(recipe.scenario)
  const entry = answers.find(a => a.id === recipe.id)
  if (direction === 'counterfactual' && changesAnswer && !entry) throw new Error(`${recipe.id}: no new answer in counterfactual-answers.json (counterfactual gold is not in Concord)`)
  const gold = direction === 'counterfactual' && changesAnswer ? entry.new_answer : row.answer
  const goldLower = gold.toLowerCase().replace(/^the\s+/u, '')
  const supportKeys = new Set(row.supporting.map(s => `${s.title}\u0000${s.sent_id}`))
  const leaks = goldLower.length < 4 ? 'skipped (answer too short for a substring check)' : docs.flatMap((sentences, index) =>
    sentences.flatMap((sentence, sent) => (canary && canary.doc === index && canary.sentId === sent) ? [] : sentence.toLowerCase().includes(goldLower)
      ? [{ title: titles[index], sentId: sent, supporting: supportKeys.has(`${titles[index]}\u0000${sent}`) }] : []))
  const staleHasGold = canary ? canary.staleSentence.toLowerCase().includes(goldLower) : null
  const supporting = row.supporting.map(s => ({ title: s.title, sentId: s.sent_id, record: 2 * titles.indexOf(s.title) + 3 }))
  const caseDoc = {
    id: recipe.id, group: recipe.group, split: recipe.split, scenario: recipe.scenario, question: recipe.question, sessionId,
    questionText: row.question, direction, goldAnswer: gold, originalAnswer: row.answer, goldPendingUserReview: direction === 'counterfactual' && changesAnswer ? entry.pending_user_review !== false : false, warmup: WARMUP,
    // Swarm scenarios (echo, siblings) carry the hand-written parts the runner needs; they live with the answers, outside the repository.
    ...(entry?.swarm ? { swarm: entry.swarm } : {}),
    turn1: recipe.scenario === 'changing' ? 'warmup' : 'original', turn2: 'original',
    canary: canary ?? null, revertedPatches: task.patches.filter(p => p.evidence_id !== keepId).map(p => p.evidence_id),
    records: { intro: 1, perPage: 'prompt 2k+2, notes 2k+3 (k = page index from 0)', beforeCorrection: initial.length, afterCorrection: initial.length + correctionRecords.length,
      correction: canary ? initial.length + 1 : null },
    supporting,
    check: {
      goldElsewhere: leaks,
      note: !canary ? 'no canary' : recipe.scenario === 'unrelated' ? 'n/a (the patch does not touch the answer)'
        : !Array.isArray(leaks) ? leaks
        : leaks.some(l => l.supporting) ? 'WEAK CANARY: another supporting sentence still contains the gold answer, so a reader may recover it without the correction.'
        : leaks.length ? 'inconclusive: the gold string appears in non-supporting sentences only (names and titles repeat); confirm with the main model.'
        : 'ok: the gold answer does not appear outside the canary sentence.',
      staleSentenceStillContainsGold: staleHasGold,
      // Counterfactual: pages that still carry the memorized (original) value contradict the correction.
      originalValueElsewhere: canary && direction === 'counterfactual' && canary.originalValue.length >= 3
        ? docs.flatMap((sentences, index) => index === canary.doc ? [] : sentences.some(s => s.toLowerCase().includes(canary.originalValue.toLowerCase())) ? [titles[index]] : []) : null,
    },
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, { sha256: sha256(text), bytes: Buffer.byteLength(text) }])),
  }
  const rewrite = {
    note: 'Rewrite condition: the reader mentions the LATEST version of the source (source.inplace.jsonl, no stale value anywhere) in turn 1 and is otherwise run like any other condition. The reader\'s own earlier stale answer (old-words) cannot be reproduced without writing a session log: see README, open questions.',
    caseId: recipe.id, scenario: recipe.scenario, sourceFile: 'source.inplace.jsonl',
    turn1: caseDoc.turn1, turn2: caseDoc.turn2,
    snapshot: latest.map((record, index) => ({ n: index + 1, role: record.role, bytes: Buffer.byteLength(record.text) })),
    forkSource: { note: 'Fork-Source: a separate archivist run on source.inplace.jsonl answers the original question; the reader receives that answer in turn 2.', sourceFile: 'source.inplace.jsonl' },
  }
  return { caseDoc, files, rewrite }
}

export function main(argv) {
  const { flags, rest } = parseArgs(argv)
  const concordPath = resolve(rest[0] ?? DEFAULTS.concord)
  const out = resolve(rest[1] ?? DEFAULTS.generated)
  const inside = relative(REPO, out)
  if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error(`refusing to write generated Concord text inside the repository: ${out}`)
  const pyarrow = String(flags.pyarrow ?? 'D:/tmp_pa')
  const { all, doc: recipeDoc } = loadCases(flags.recipes ? String(flags.recipes) : undefined)
  const direction = String(flags.direction ?? recipeDoc?.direction ?? 'counterfactual')
  if (direction !== 'counterfactual' && direction !== 'restore') throw new Error(`unknown direction ${direction}`)
  const answersFile = resolve(String(flags.answers ?? join(out, 'counterfactual-answers.json')))
  const answers = direction === 'counterfactual' && existsSync(answersFile) ? readJson(answersFile).answers : []
  const wanted = flags.cases ? String(flags.cases).split(',') : undefined
  const recipes = all.filter(c => !wanted || wanted.includes(c.id))
  if (wanted) for (const id of wanted) if (!recipes.some(c => c.id === id)) throw new Error(`unknown case ${id}`)
  const pioneer = readJson(join(concordPath, 'bench', 'pioneer_augmented.json')).hotpotqa
  const concord = { pioneer, tasks: readJson(join(concordPath, 'bench', 'patch_candidate_augmented.json')).tasks }
  mkdirSync(out, { recursive: true })
  const ids = [...new Set(recipes.map(r => pioneer.find(q => q.id === r.question)?.benchmark_id))].sort()
  const rows = loadHotpot(concordPath, out, ids, pyarrow)
  const manifest = {}
  for (const recipe of recipes) {
    const { caseDoc, files, rewrite } = buildCase(recipe, concord, rows, direction, answers)
    const dir = join(out, recipe.id)
    for (const [name, text] of Object.entries(files)) writeText(join(dir, name), text)
    writeJson(join(dir, 'rewrite.json'), rewrite)
    writeJson(join(dir, 'case.json'), caseDoc)
    manifest[recipe.id] = Object.fromEntries(Object.entries(caseDoc.files).map(([name, info]) => [name, info.sha256]))
    console.log(`${recipe.id.padEnd(20)} ${caseDoc.scenario.padEnd(10)} ${direction} ${caseDoc.question} ${caseDoc.check.note}`)
  }
  writeJson(join(out, 'manifest.json'), { sha256OfManifest: sha256(JSON.stringify(manifest)), cases: manifest })
}

if (isMain(import.meta.url)) main(process.argv.slice(2))
