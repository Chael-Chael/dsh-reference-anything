// Aggregate the 协作稿 4.5 metrics from a batch of runs (run.mjs) and its judgments (judge.mjs).
//
//   node eval/handoff/report.mjs <runs-batch-dir> [--json]
//
// Per preset and scenario: accuracy, delivery (a push reached the reader before it answered), steps from the change
// to receipt, miss-cache input tokens per correct answer, context bytes the plugin added, pushes and steers per
// run, citation rate and correctness, and consistency across repeats. Writes report.json and report.md next to
// the runs. Numbers from a smoke batch are plumbing checks, not experimental results.
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isMain, median, parseArgs, readJson, writeJson, writeText } from './lib.mjs'

const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
const fmt = (x, digits = 2) => x === null || x === undefined ? '-' : Number.isInteger(x) ? String(x) : x.toFixed(digits)
const share = (xs, pred) => xs.length ? xs.filter(pred).length / xs.length : null

export function loadBatch(batch) {
  const judged = existsSync(join(batch, 'judged.json')) ? readJson(join(batch, 'judged.json')) : { runs: {} }
  const judgedAll = existsSync(join(batch, 'judged-all.json')) ? readJson(join(batch, 'judged-all.json')) : { runs: {} }
  const runs = readdirSync(batch, { withFileTypes: true }).filter(d => d.isDirectory() && existsSync(join(batch, d.name, 'result.json')))
    .map(d => readJson(join(batch, d.name, 'result.json'))).map(run => ({ ...run, judge: judged.runs[run.runId], judgeAll: judgedAll.runs[run.runId] }))
  return { runs, judged }
}

export function summarize(runs) {
  const groups = new Map()
  for (const run of runs) {
    const label = run.fanout ? `${run.preset} x${run.fanout.n} readers` : run.kind === 'chain' ? `${run.preset} chain:${run.variant}` : run.preset
    const key = `${label}|${run.scenario}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(run)
  }
  const rows = []
  for (const [key, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const [preset, scenario] = key.split('|')
    const done = group.filter(r => r.status === 'completed')
    const judgedRuns = done.filter(r => r.judge && r.judge.correct !== null)
    const correct = judgedRuns.filter(r => r.judge.correct)
    const post = done.map(r => r.turns.find(t => t.turn === 2)).filter(Boolean)
    const changed = done.filter(r => r.scenario !== 'nochange')
    const miss = done.reduce((n, r) => n + r.usage.total.input + r.usage.total.cacheWrite, 0)
    const withCitations = done.map(r => r.citationVerdict).filter(Boolean)
    // Consistency: for every (case) with >= 2 repeats, whether all repeats agree on correctness.
    const byCase = new Map()
    for (const r of judgedRuns) byCase.set(r.case, [...byCase.get(r.case) ?? [], r.judge.correct])
    const multi = [...byCase.values()].filter(v => v.length >= 2)
    rows.push({
      preset, scenario, runs: group.length, completed: done.length, judged: judgedRuns.length,
      accuracy: judgedRuns.length ? correct.length / judgedRuns.length : null,
      oldValueRate: share(judgedRuns, r => r.judge.oldValuePresent === true),
      delivery: changed.length ? share(changed.map(r => r.turns.find(t => t.turn === 2)).filter(Boolean), t => t.pushedBeforeAnswer) : null,
      stepsToReceiptMedian: median(post.map(t => t.stepsToReceipt).filter(v => v !== null)),
      missPerCorrect: correct.length ? miss / correct.length : null,
      missPerRun: done.length ? miss / done.length : null,
      outputPerRun: mean(done.map(r => r.usage.total.output)),
      cacheReadPerRun: mean(done.map(r => r.usage.total.cacheRead)),
      contextBytesAdded: mean(done.map(r => r.turns.reduce((n, t) => n + t.bytes.push + t.bytes.steer, 0))),
      pushesPerRun: mean(done.map(r => r.turns.reduce((n, t) => n + t.pushes.length, 0))),
      steersPerRun: mean(done.map(r => r.turns.reduce((n, t) => n + t.steers, 0))),
      stepsPerRun: mean(done.map(r => r.turns.reduce((n, t) => n + t.steps, 0))),
      citationRate: share(withCitations, c => c.any),
      citationCorrect: share(withCitations.filter(c => c.any), c => c.correct),
      citesCorrection: share(withCitations, c => c.citesCorrection),
      consistency: multi.length ? multi.filter(v => v.every(x => x === v[0])).length / multi.length : null,
      toolErrorsPerRun: mean(done.map(r => r.turns.reduce((n, t) => n + t.toolErrors, 0))),
    })
  }
  return rows
}

const sum = (xs, f) => xs.reduce((n, x) => n + f(x), 0)
const group = (runs, keyOf) => { const m = new Map(); for (const r of runs) { const k = keyOf(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r) } return [...m].sort(([a], [b]) => a.localeCompare(b)) }

/** Message conditions (swarm.mjs message): delivery and interruption, per preset. */
export function treeRows(runs) {
  return group(runs.filter(r => r.tree && r.status === 'completed'), r => r.preset).map(([preset, g]) => ({
    preset, runs: g.length,
    accuracy: (() => { const j = g.filter(r => r.judge && r.judge.correct !== null); return j.length ? j.filter(r => r.judge.correct).length / j.length : null })(),
    delivered: share(g, r => r.tree.delivered), deliveredWithNewValue: share(g, r => r.tree.deliveredWithNewValue), deliveredBeforeQuestion: share(g, r => r.tree.deliveredBeforeQuestion),
    sourceTurnsAfter: mean(g.map(r => r.tree.source.turnsAfterCorrection)), sourceRequestsAfter: mean(g.map(r => r.tree.source.requestsAfterCorrection)), sourceSends: mean(g.map(r => r.tree.source.sendsAfterCorrection)),
    readerExtraTurns: mean(g.map(r => r.tree.reader.extraTurns)), readerAsked: share(g, r => r.tree.reader.askedSource > 0),
    coordinationMiss: mean(g.map(r => r.usage.coordination.input + r.usage.coordination.cacheWrite)), coordinationOut: mean(g.map(r => r.usage.coordination.output)),
    missTotal: mean(g.map(r => r.usage.total.input + r.usage.total.cacheWrite)), rootMiss: mean(g.map(r => r.usage.root.input + r.usage.root.cacheWrite)),
    faithful: share(g, r => r.faithful && r.faithful.sourcePrompt && r.faithful.readerPrompt && r.faithful.correction && r.faithful.question),
  }))
}

/** Reader scaling (swarm.mjs fanout): per preset and reader count. */
export function scalingRows(runs) {
  return group(runs.filter(r => r.fanout), r => `${r.preset}|${String(r.fanout.n).padStart(3, '0')}|${r.case}`).map(([key, g]) => {
    const [preset, n, caseId] = key.split('|')
    const done = g.filter(r => r.status === 'completed')
    const pushes = done.map(r => sum(r.turns, t => t.pushes?.length ?? 0))
    const j = done.filter(r => r.judge && r.judge.correct !== null)
    const miss = sum(done, r => r.usage.total.input + r.usage.total.cacheWrite)
    return { preset, readers: Number(n), case: caseId, completed: done.length, pushesTotal: sum(pushes, x => x), pushesPerReader: done.length ? sum(pushes, x => x) / done.length : null,
      missTotal: miss, missPerReader: done.length ? miss / done.length : null, outputTotal: sum(done, r => r.usage.total.output),
      accuracy: j.length ? j.filter(r => r.judge.correct).length / j.length : null, consistent: j.length ? j.every(r => r.judge.correct === j[0].judge.correct) : null }
  })
}

/** Fork conditions: did the reader fork, did the result merge back, what the children cost. */
export function forkRows(runs) {
  return group(runs.filter(r => r.preset === 'fork-merge' || r.preset === 'fork-source'), r => r.preset).map(([preset, g]) => {
    const done = g.filter(r => r.status === 'completed')
    const kids = r => r.children ?? []
    const j = done.filter(r => r.judge && r.judge.correct !== null)
    return { preset, runs: g.length, completed: done.length,
      forked: preset === 'fork-merge' ? share(done, r => kids(r).length > 0) : null, merged: preset === 'fork-merge' ? share(done, r => kids(r).some(c => c.merged)) : null,
      childrenPerRun: mean(done.map(r => kids(r).length)), childMiss: mean(done.map(r => sum(kids(r), c => c.usage.input + c.usage.cacheWrite))),
      archivistMiss: preset === 'fork-source' ? mean(done.map(r => sum(r.sideRuns ?? [], s => (s.usage?.input ?? 0) + (s.usage?.cacheWrite ?? 0)))) : null,
      missTotal: mean(done.map(r => r.usage.total.input + r.usage.total.cacheWrite)), outputTotal: mean(done.map(r => r.usage.total.output)),
      contextBytes: mean(done.map(r => r.turns.reduce((n, t) => n + t.bytes.push + t.bytes.steer, 0))), stepsPerRun: mean(done.map(r => r.turns.reduce((n, t) => n + t.steps, 0))),
      accuracy: j.length ? j.filter(r => r.judge.correct).length / j.length : null,
      accuracyAllText: (() => { const k = done.filter(r => r.judgeAll && r.judgeAll.correct !== null); return k.length ? k.filter(r => r.judgeAll.correct).length / k.length : null })() }
  })
}

/** Chains and single-reader system tests, as recorded (PASS/FAIL checks are the run's own). */
export function checkRows(runs) {
  return [
    ...runs.filter(r => r.chain).map(r => ({ run: r.runId, status: r.status, pushesToC: r.chain.pushesToC.length, basis: r.chain.basisPushes, checks: r.chain.checks && r.chain.variant === 'granted' && 'leakedEmbedInContext' in r.chain.checks ? { ...r.chain.checks, pass: null, control: 'C may read A: leaks are expected' } : r.chain.checks ?? null, answer: (r.turns.at(-1)?.answer ?? '').slice(0, 80) })),
    ...runs.filter(r => r.kind && 'pass' in r).map(r => ({ run: r.runId, status: r.status, pass: r.pass, checks: Object.fromEntries(Object.entries(r).filter(([k]) => !['runId', 'status', 'usage', 'turns', 'answer', 'note', 'pass', 'kind', 'preset'].includes(k))) })),
  ]
}

export function markdown(rows, meta, extra = {}) {
  const head = ['preset', 'scenario', 'runs', 'judged', 'accuracy', 'old value', 'delivered', 'steps to receipt', 'miss tok / correct', 'miss tok / run', 'out tok / run', 'ctx bytes added', 'pushes / run', 'steers / run', 'steps / run', 'cites', 'cite correct', 'consistency']
  const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`]
  for (const r of rows) lines.push(`| ${[r.preset, r.scenario, `${r.completed}/${r.runs}`, r.judged, fmt(r.accuracy), fmt(r.oldValueRate), fmt(r.delivery), fmt(r.stepsToReceiptMedian), fmt(r.missPerCorrect, 0), fmt(r.missPerRun, 0), fmt(r.outputPerRun, 0), fmt(r.contextBytesAdded, 0), fmt(r.pushesPerRun), fmt(r.steersPerRun), fmt(r.stepsPerRun), fmt(r.citationRate), fmt(r.citationCorrect), fmt(r.consistency)].join(' | ')} |`)
  const table = (title, head, body) => body.length ? `\n## ${title}\n\n| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${body.map(r => `| ${r.join(' | ')} |`).join('\n')}\n` : ''
  const sections = [
    table('Message conditions (tree runs)', ['preset', 'runs', 'accuracy', 'delivered before answer', 'with new value', 'before question', 'source turns after', 'source requests after', 'source sends', 'reader extra turns', 'reader asked', 'coordination miss tok', 'coordination out tok', 'miss tok total (source+reader)', 'root overhead miss', 'root relayed faithfully'],
      (extra.tree ?? []).map(r => [r.preset, r.runs, fmt(r.accuracy), fmt(r.delivered), fmt(r.deliveredWithNewValue), fmt(r.deliveredBeforeQuestion), fmt(r.sourceTurnsAfter), fmt(r.sourceRequestsAfter), fmt(r.sourceSends), fmt(r.readerExtraTurns), fmt(r.readerAsked), fmt(r.coordinationMiss, 0), fmt(r.coordinationOut, 0), fmt(r.missTotal, 0), fmt(r.rootMiss, 0), fmt(r.faithful)])),
    table('Reader scaling (fan-out)', ['preset', 'readers', 'case', 'completed', 'pushes total', 'pushes / reader', 'miss tok total', 'miss tok / reader', 'out tok total', 'accuracy', 'readers agree'],
      (extra.scaling ?? []).map(r => [r.preset, r.readers, r.case, r.completed, r.pushesTotal, fmt(r.pushesPerReader), fmt(r.missTotal, 0), fmt(r.missPerReader, 0), fmt(r.outputTotal, 0), fmt(r.accuracy), r.consistent === null ? '-' : r.consistent])),
    table('Fork conditions', ['preset', 'runs', 'completed', 'forked', 'merged back', 'children / run', 'child miss tok', 'archivist miss tok', 'miss tok / run (all sides)', 'out tok / run', 'ctx bytes added', 'steps / run', 'accuracy (last text)', 'accuracy (all text)'],
      (extra.fork ?? []).map(r => [r.preset, r.runs, r.completed, fmt(r.forked), fmt(r.merged), fmt(r.childrenPerRun), fmt(r.childMiss, 0), fmt(r.archivistMiss, 0), fmt(r.missTotal, 0), fmt(r.outputTotal, 0), fmt(r.contextBytes, 0), fmt(r.stepsPerRun), fmt(r.accuracy), fmt(r.accuracyAllText)])),
    table('Chains and system tests', ['run', 'status', 'result'], (extra.checks ?? []).map(r => [r.run, r.status, '`' + JSON.stringify(r.pass !== undefined ? { pass: r.pass, ...r.checks } : { pushesToC: r.pushesToC, basis: r.basis, ...r.checks }) + '`'])),
  ].join('')
  return `# Handoff report: ${meta.batch}\n\n${meta.warning ? `> ${meta.warning}\n\n` : ''}${lines.join('\n')}\n${sections}`
}

function main(argv) {
  const { flags, rest } = parseArgs(argv, ['json'])
  const batch = resolve(rest[0] ?? '')
  if (!rest[0] || !existsSync(batch)) throw new Error('usage: report.mjs <runs-batch-dir>')
  const { runs, judged } = loadBatch(batch)
  const plain = runs.filter(r => Array.isArray(r.turns) && !('pass' in r))
  const rows = summarize(plain)
  const extra = { tree: treeRows(runs), scaling: scalingRows(runs), fork: forkRows(runs), checks: checkRows(runs) }
  const warning = [!judged.formal ? 'Judge not formal (same model as the reader, or not judged yet): dev plumbing numbers only.' : '', runs.some(r => r.provenance?.model?.includes('free')) ? 'Free dev model: these numbers say nothing about the main model.' : ''].filter(Boolean).join(' ')
  const meta = { batch: batch.split(/[\\/]/u).at(-1), warning }
  writeJson(join(batch, 'report.json'), { ...meta, rows, ...extra })
  writeText(join(batch, 'report.md'), markdown(rows, meta, extra))
  console.log(flags.json ? JSON.stringify({ rows, ...extra }, null, 2) : markdown(rows, meta, extra))
}

if (isMain(import.meta.url)) { try { main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exit(1) } }
