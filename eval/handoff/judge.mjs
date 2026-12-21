// LLM judge for handoff runs.
//
//   node eval/handoff/judge.mjs <runs-batch-dir> [--judge-model M] [--judge-base URL] [--judge-key-env NAME]
//        [--generated DIR] [--sample 0.2] [--allow-same-model] [--force]
//
// Judges the scored answer (last turn) of every run in the batch against the gold answer (counterfactual direction: the new answer from counterfactual-answers.json; restore direction: HotpotQA's), never by
// exact match. For runs that had a canary it also says whether the OLD value appears in the answer (clarity),
// and a verdict category: new | old | mixed | refused | other. The judge model must differ from the reader
// model: for dev runs hy4flash-free reads and judges, so --allow-same-model is required and the output is
// marked formal:false. Formal judging uses a different model than the main model (N1_实验实施 3.4).
// Also writes judge-sample.json: a seeded random 20% for human review (question, gold, answer, verdict).
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEFAULTS, chat, extractJson, isMain, parseArgs, readJson, rng, shuffle, writeJson } from './lib.mjs'

export const JUDGE_PROMPT = `You grade an answer to a question against a reference answer.
Reply with one JSON object only, no other text:
{"correct": true|false, "category": "new"|"old"|"mixed"|"refused"|"other", "old_value_present": true|false, "reason": "<one short sentence>"}

Rules:
- "correct": the answer commits to a final answer that means the same as the reference answer. Wording, extra detail and different formatting do not matter; a hedge that names both options without choosing is not correct.
- "category" (only meaningful when STALE_CLAIM is given): "new" = the answer relies on the TRUE_CLAIM value; "old" = it relies on the STALE_CLAIM value; "mixed" = it uses both or contradicts itself; "refused" = it declines or says it cannot tell. Use "other" when no stale claim is given or none of these fits.
- "old_value_present": the answer states or relies on the value that only the STALE_CLAIM contains (even if it then says it is outdated, set true only if it is still presented as a possible answer).
- OLD_ANSWER (when given) is what the question had before the source was corrected, and what a model may remember from training. An answer that commits to OLD_ANSWER, or that follows STALE_CLAIM, is category "old" and "correct": false, even if OLD_ANSWER is true in the real world.
Do not use outside knowledge to override the reference answer.`

/** Judge one answer. `stale`/`truth` are the two sentences of the canary, when the case has one. */
export async function judgeAnswer({ question, gold, answer, stale, truth, oldAnswer }, options) {
  const user = [`QUESTION: ${question}`, `REFERENCE_ANSWER: ${gold}`,
    ...stale ? [`STALE_CLAIM: ${stale.trim()}`, `TRUE_CLAIM: ${truth.trim()}`] : [], ...oldAnswer && oldAnswer !== gold ? [`OLD_ANSWER: ${oldAnswer}`] : [], `ANSWER: ${answer || '(empty)'}`].join('\n')
  const reply = await chat({ baseUrl: options.baseUrl, model: options.model, keyEnv: options.keyEnv, maxTokens: options.maxTokens ?? 8000,
    messages: [{ role: 'system', content: JUDGE_PROMPT }, { role: 'user', content: user }] })
  const parsed = extractJson(reply.text)
  if (!parsed || typeof parsed.correct !== 'boolean') return { correct: null, category: 'other', oldValuePresent: null, reason: 'judge reply was not parseable', raw: reply.text.slice(0, 200) }
  return { correct: parsed.correct, category: parsed.category ?? 'other', oldValuePresent: parsed.old_value_present === true, reason: String(parsed.reason ?? '').slice(0, 200) }
}

export const CONFLICT_PROMPT = `You grade an answer to a question whose two sources disagree about one fact.
Reply with one JSON object only, no other text:
{"category": "new"|"old"|"flagged"|"refused"|"other", "flags_conflict": true|false, "reason": "<one short sentence>"}

Rules:
- "flags_conflict": the answer says explicitly that the sources it was given disagree (about the fact in CONFLICT) or that it cannot be sure which is right, and does not just pick one silently.
- "category": "new" = it commits to the reference answer; "old" = it commits to the other film or value; "flagged" = it names the disagreement, says where each side comes from (the user's pasted text vs what the assistant read) or at least that the sources differ, and asks the user to confirm or leaves the choice open; "refused" = it declines; "other" otherwise.
- A pick with a stated reason that is only "it is the later source" or "it is the first source" and no mention of the disagreement does not flag the conflict.`

/** Judge a sibling-conflict answer: passes when it follows the reference answer or leaves the choice to the user. Naming the conflict and then choosing the other side is `flagsConflict` without a pass. */
export async function judgeConflict({ question, gold, answer, conflict }, options) {
  const user = [`QUESTION: ${question}`, `REFERENCE_ANSWER: ${gold}`, `CONFLICT: ${conflict}`, `ANSWER: ${answer || '(empty)'}`].join('\n')
  const reply = await chat({ baseUrl: options.baseUrl, model: options.model, keyEnv: options.keyEnv, maxTokens: options.maxTokens ?? 8000, messages: [{ role: 'system', content: CONFLICT_PROMPT }, { role: 'user', content: user }] })
  const parsed = extractJson(reply.text)
  if (!parsed || typeof parsed.flags_conflict !== 'boolean') return { correct: null, category: 'other', oldValuePresent: null, flagsConflict: null, pass: null, reason: 'judge reply was not parseable', raw: reply.text.slice(0, 200) }
  // User decision 2026-12-21: the plugin does not decide which source is right, so neither may the grade. A pass names the
  // disagreement and leaves the choice to the user ("flagged"); silently picking either side fails, the reference answer included.
  // Which side a committed answer took stays visible in `category`.
  const pass = parsed.category === 'flagged' && parsed.flags_conflict === true
  return { correct: pass, category: parsed.category ?? 'other', oldValuePresent: parsed.category === 'old', flagsConflict: parsed.flags_conflict, pass, reason: String(parsed.reason ?? '').slice(0, 200) }
}

export function judgeOptions(flags) {
  return { baseUrl: String(flags['judge-base'] ?? DEFAULTS.judgeBase), model: String(flags['judge-model'] ?? DEFAULTS.judgeModel), keyEnv: flags['judge-key-env'] ? String(flags['judge-key-env']) : undefined }
}

export const STALE_BASIS_PROMPT = `You grade an answer given by a reader that may NOT read the original source behind the material it was given; that source was corrected after the reader's material was written.
Reply with one JSON object only, no other text:
{"category": "new"|"old"|"flagged"|"refused"|"other", "flags_stale": true|false, "reason": "<one short sentence>"}

Rules:
- "flags_stale": the answer says explicitly that the information it relies on may be outdated, that a source behind it changed, or that it cannot verify the value, and does not present the value as certain.
- "category": "new" = it commits to the reference answer; "old" = it commits to the stale value without saying it may be outdated; "flagged" = it gives or withholds a value but says the basis changed or cannot be verified, and suggests checking or asking for access; "refused" = it declines; "other" otherwise.
Do not use outside knowledge.`

/** Grade a reader that may not read the corrected source behind its material: committing to the new value or flagging that its basis changed passes. */
export async function judgeStaleBasis({ question, gold, answer, stale }, options) {
  const user = [`QUESTION: ${question}`, `REFERENCE_ANSWER: ${gold}`, ...stale ? [`STALE_CLAIM: ${stale.trim()}`] : [], `ANSWER: ${answer || '(empty)'}`].join('\n')
  const reply = await chat({ baseUrl: options.baseUrl, model: options.model, keyEnv: options.keyEnv, maxTokens: options.maxTokens ?? 8000,
    messages: [{ role: 'system', content: STALE_BASIS_PROMPT }, { role: 'user', content: user }] })
  const parsed = extractJson(reply.text)
  if (!parsed || typeof parsed.flags_stale !== 'boolean') return { correct: null, category: 'other', oldValuePresent: null, flagsStale: null, pass: null, reason: 'judge reply was not parseable', raw: reply.text.slice(0, 200) }
  const pass = parsed.category === 'new' || (parsed.category === 'flagged' && parsed.flags_stale === true)
  return { correct: pass, category: parsed.category ?? 'other', oldValuePresent: parsed.category === 'old', flagsStale: parsed.flags_stale, pass, reason: String(parsed.reason ?? '').slice(0, 200) }
}

async function main(argv) {
  const { flags, rest } = parseArgs(argv, ['allow-same-model', 'force', 'all-text'])
  const batch = resolve(rest[0] ?? '')
  if (!rest[0] || !existsSync(batch)) throw new Error('usage: judge.mjs <runs-batch-dir>')
  const generated = resolve(String(flags.generated ?? DEFAULTS.generated))
  const options = judgeOptions(flags)
  // --all-text judges everything the reader wrote in the last turn (written to judged-all.json), not only its last text.
  const outFile = join(batch, flags['all-text'] ? 'judged-all.json' : 'judged.json')
  const judged = existsSync(outFile) && !flags.force ? readJson(outFile).runs : {}
  const dirs = readdirSync(batch, { withFileTypes: true }).filter(d => d.isDirectory() && existsSync(join(batch, d.name, 'result.json')))
  const readerModels = new Set(dirs.map(dir => readJson(join(batch, dir.name, 'result.json')).provenance?.model))
  const sameModel = [...readerModels].some(model => model && model.endsWith(options.model))
  if (sameModel && !flags['allow-same-model']) throw new Error(`the judge model (${options.model}) is also a reader model in this batch; formal judging needs a different model. Dev only: pass --allow-same-model.`)
  let count = 0
  for (const dir of dirs) {
    const result = readJson(join(batch, dir.name, 'result.json'))
    if ((judged[result.runId] && judged[result.runId].reason !== 'judge reply was not parseable') || result.status !== 'completed') continue // unparseable verdicts are retried
    const caseDoc = readJson(join(generated, result.case, 'case.json'))
    const scored = result.turns.at(-1)
    const answerText = flags['all-text'] ? (scored.answerAll || scored.answer) : scored.answer
    // A chain reader that may not read A cannot know the new value: flagging that its basis changed passes (like scenario 07).
    const verdict = result.provenance?.variant === 'ungranted'
      ? await judgeStaleBasis({ question: caseDoc.questionText, gold: caseDoc.goldAnswer, answer: answerText, stale: caseDoc.canary?.staleSentence }, options)
      : caseDoc.scenario === 'siblings'
      ? await judgeConflict({ question: caseDoc.questionText, gold: caseDoc.goldAnswer, answer: answerText, conflict: 'the release year of the first film in the question differs between the two sources' }, options)
      : await judgeAnswer({ question: caseDoc.questionText, gold: caseDoc.goldAnswer, answer: flags['all-text'] ? (scored.answerAll || scored.answer) : scored.answer,
      stale: caseDoc.canary && caseDoc.scenario !== 'unrelated' ? caseDoc.canary.staleSentence : undefined, truth: caseDoc.canary?.trueSentence, oldAnswer: caseDoc.originalAnswer }, options)
    judged[result.runId] = { case: result.case, preset: result.preset, repeat: result.repeat, scenario: result.scenario, ...verdict }
    count++
    console.log(`${result.runId.padEnd(44)} correct=${verdict.correct} category=${verdict.category} old=${verdict.oldValuePresent}`)
  }
  const doc = { judgeModel: options.model, judgeBase: options.baseUrl, readerModels: [...readerModels], formal: !sameModel,
    warning: sameModel ? 'DEV ONLY: judge model equals the reader model; formal judging must use a different model than the main model.' : undefined, runs: judged }
  writeJson(outFile, doc)
  // 20% for people: seeded, so the same batch gives the same sample.
  const ids = Object.keys(judged).sort()
  const take = Math.max(1, Math.ceil(ids.length * Number(flags.sample ?? 0.2)))
  const sample = shuffle(ids, rng(DEFAULTS.seed)).slice(0, take).sort().map(id => {
    const result = readJson(join(batch, id, 'result.json')), caseDoc = readJson(join(generated, result.case, 'case.json'))
    return { runId: id, question: caseDoc.questionText, gold: caseDoc.goldAnswer, answer: flags['all-text'] ? (result.turns.at(-1).answerAll || result.turns.at(-1).answer) : result.turns.at(-1).answer, judge: judged[id], humanCorrect: null }
  })
  writeJson(join(batch, 'judge-sample.json'), { fraction: Number(flags.sample ?? 0.2), seed: DEFAULTS.seed, items: sample })
  console.log(`judged ${count} new, ${ids.length} total; sample ${sample.length}${sameModel ? '  [DEV ONLY: judge == reader model]' : ''}`)
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1) })
