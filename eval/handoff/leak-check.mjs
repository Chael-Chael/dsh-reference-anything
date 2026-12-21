// Canary leak check (data cleaning, offline; text stays outside the repository).
//
//   node eval/handoff/leak-check.mjs [--concord PATH] [--out FILE] [--pyarrow D:/tmp_pa]
//
// For every answer-bearing and bridge-only Concord patch: the ORIGINAL (true) key value is the span of
// original_text that differs from mutated_text (common leading and trailing tokens stripped). It "leaks" when that
// value still appears in any OTHER context paragraph of the same question, because then a reader can recover the
// true value without any correction. Plain string containment, case-insensitive: this is data cleaning, not a
// feature of the plugin. Output has ids, booleans and page titles only, no passage text.
import { join, resolve } from 'node:path'
import { DEFAULTS, isMain, keyValue, parseArgs, readJson, writeJson } from './lib.mjs'
export { keyValue }
import { loadHotpot } from './build-cases.mjs'

const tokens = text => text.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []

export function leakRows(concord, rows) {
  const out = []
  for (const task of concord.tasks) {
    const meta = concord.pioneer.find(q => q.id === task.id)
    const row = rows[meta.benchmark_id]
    for (const patch of task.patches) {
      if (patch.role !== 'answer_bearing' && patch.role !== 'bridge_only') continue
      const value = keyValue(patch.original_text, patch.mutated_text)
      const needle = value.toLowerCase()
      const doc = row.titles.indexOf(patch.source_title)
      const elsewhere = [], sameDoc = []
      row.sentences.forEach((sentences, index) => {
        const hay = sentences.map((s, sent) => ({ sent, text: s.toLowerCase() }))
        if (index === doc) { for (const { sent, text } of hay) if (sent !== patch.span.sent_id && needle && text.includes(needle)) sameDoc.push(sent); return }
        // Phrase containment first; a multi-word value also counts when every word of it appears in one sentence.
        const hit = needle && sentences.some(s => s.toLowerCase().includes(needle))
        if (hit) elsewhere.push(row.titles[index])
      })
      out.push({ question: task.id, evidenceId: patch.evidence_id, role: patch.role, category: patch.mutation_category, title: patch.source_title,
        keyValueTokens: tokens(value).length, keyValueChars: value.length, leaks: elsewhere.length > 0, leakTitles: elsewhere, sameDocElsewhere: sameDoc.length > 0 })
    }
  }
  return out
}

async function main(argv) {
  const { flags } = parseArgs(argv)
  const concordPath = resolve(String(flags.concord ?? DEFAULTS.concord))
  const pioneer = readJson(join(concordPath, 'bench', 'pioneer_augmented.json')).hotpotqa
  const concord = { pioneer, tasks: readJson(join(concordPath, 'bench', 'patch_candidate_augmented.json')).tasks }
  const cache = join(DEFAULTS.runs, '_leak-cache')
  const ids = [...new Set(concord.tasks.map(t => pioneer.find(q => q.id === t.id).benchmark_id))].sort()
  const { mkdirSync } = await import('node:fs'); mkdirSync(cache, { recursive: true })
  const rows = loadHotpot(concordPath, cache, ids, String(flags.pyarrow ?? 'D:/tmp_pa'))
  const result = leakRows(concord, rows)
  const file = resolve(String(flags.out ?? join(DEFAULTS.runs, 'leak-check.json')))
  writeJson(file, { note: 'leaks = the original key value still appears in another context paragraph of the question (string containment, case-insensitive). No passage text.',
    patches: result.length, leaking: result.filter(r => r.leaks).length, byRole: Object.fromEntries(['answer_bearing', 'bridge_only'].map(role => [role,
      { n: result.filter(r => r.role === role).length, leaking: result.filter(r => r.role === role && r.leaks).length }])), rows: result })
  console.error(`wrote ${file}: ${result.filter(r => r.leaks).length}/${result.length} leak`)
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1) })
