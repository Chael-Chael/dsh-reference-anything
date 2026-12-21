// Closed-book filter: ask a model each question with NO material and record which ones it answers correctly.
// Questions it answers are dropped from the case list (N1_实验实施 1.6 item 1).
//
//   node eval/handoff/closed-book.mjs [--questions hotpotqa-14,hotpotqa-17 | --cases id,id | --all-recipes]
//        [--model M] [--base URL] [--key-env NAME] [--judge-model M] [--judge-base URL] [--judge-key-env NAME]
//        [--concord PATH] [--out DIR] [--repeat 1]
//
// The real filter must use the main model (DeepSeek V4.1 Flash) and needs the user's go-ahead. The default
// model here is the free dev model, which only tests the plumbing. Output (questions and gold answers are
// Concord text) goes outside the repository: <generated>/closed-book.json.
import { join, resolve } from 'node:path'
import { DEFAULTS, chat, isMain, loadCases, parseArgs, readJson, writeJson } from './lib.mjs'
import { judgeAnswer, judgeOptions } from './judge.mjs'

async function main(argv) {
  const { flags } = parseArgs(argv, ['all-recipes'])
  const concord = resolve(String(flags.concord ?? DEFAULTS.concord))
  const out = resolve(String(flags.out ?? join(DEFAULTS.generated, 'closed-book.json')))
  const { all } = loadCases()
  let questions
  if (flags.questions) questions = String(flags.questions).split(',')
  else if (flags.cases) questions = all.filter(c => String(flags.cases).split(',').includes(c.id)).map(c => c.question)
  else if (flags['all-recipes']) questions = [...new Set([...all.flatMap(c => [c.question, ...(c.alternates ?? [])])])]
  else throw new Error('pass --questions, --cases or --all-recipes')
  const pioneer = readJson(join(concord, 'bench', 'pioneer_augmented.json')).hotpotqa
  const model = String(flags.model ?? DEFAULTS.judgeModel), baseUrl = String(flags.base ?? DEFAULTS.judgeBase)
  const keyEnv = flags['key-env'] ? String(flags['key-env']) : undefined
  const judge = judgeOptions(flags)
  const results = {}
  for (const id of [...new Set(questions)].sort()) {
    const row = pioneer.find(q => q.id === id)
    if (!row) throw new Error(`unknown question ${id}`)
    const reply = await chat({ baseUrl, model, keyEnv, maxTokens: Number(flags['max-tokens'] ?? 8000), messages: [
      { role: 'user', content: `Answer the question as briefly as you can. You have no documents: answer from what you know, and if you do not know, give your best single guess.\n\nQuestion: ${row.question}` }] })
    const verdict = await judgeAnswer({ question: row.question, gold: row.answer, answer: reply.text }, judge)
    results[id] = { answer: reply.text.trim().slice(0, 400), correct: verdict.correct, reason: verdict.reason }
    console.log(`${id}  correct=${verdict.correct}`)
  }
  const doc = { model, judgeModel: judge.model, note: model === DEFAULTS.judgeModel ? 'DEV PLUMBING RUN with the free model: not the filter. The real filter uses the main model.' : undefined,
    answeredCorrectly: Object.entries(results).filter(([, r]) => r.correct === true).map(([id]) => id), results }
  writeJson(out, doc)
  console.log(`wrote ${out}; answered without material: ${doc.answeredCorrectly.join(', ') || 'none'}`)
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1) })
