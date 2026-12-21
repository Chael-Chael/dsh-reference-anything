#!/usr/bin/env node
// Read-only diagnostic: why did a chain run (A -> B -> C) produce no basis event? Prints a short summary, never record text.
//   node eval/handoff/diag-basis.mjs <run dir>        (needs a Node that strips types: imports src/*.ts)
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { REPO } from './lib.mjs'

const src = rel => import(pathToFileURL(join(REPO, 'src', rel)).href)
const events = file => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
const short = value => createHash('sha1').update(String(value)).digest('hex').slice(0, 6)
const out = []
const say = line => out.push(line)

export async function diagnose(dir) {
  const { sessionDoc } = await src('sources/dsh-session/index.ts')
  const { rebuildLedger } = await src('coherence/ledger.ts')
  const { textFingerprint } = await src('coherence/address.ts')
  const { basisRows } = await src('coherence/provenance.ts')
  const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
  const bId = result.chain?.bSession
  const bEvents = events(join(dir, 'B-session.jsonl')), cEvents = events(join(dir, 'C-session.jsonl'))

  // 1. B as the watcher would load it.
  const { main } = sessionDoc(bId, bEvents)
  const rowsOf = item => basisRows(item.provenance).map(row => ({ ...row, key: `${row.source}:${short(row.id)}#${row.n}=${String(row.fp).slice(0, 8)}${row.start !== undefined ? '(fragment)' : ''}` }))
  const pinned = main.flatMap(item => basisRows(item.provenance)).filter(row => row.pin)
  say(`B pins on basis rows: ${pinned.length}${pinned[0] ? ` (first n=${pinned[0].pin.n} fp=${String(pinned[0].pin.fp).slice(0, 8)})` : ''}`)
  say(`B ${short(bId)}: ${main.length} records, ${main.filter(item => item.provenance).length} with provenance`)
  for (const [index, item] of main.entries()) {
    const rows = rowsOf(item)
    say(`  #${index + 1} ${item.role ?? '-'} ${rows.length ? `basis[${rows.length}] ${rows.slice(0, 3).map(row => row.key).join(' ')}${rows.length > 3 ? ' …' : ''}` : 'no provenance'}`)
  }

  // 2. C's ledger entry for B.
  const messages = cEvents.flatMap(event => {
    const data = event.data
    if (!data || typeof data !== 'object') return []
    if (event.type === 'user/message') return [data]
    if (event.type === 'assistant/message' && data.message) return [data.message]
    if (event.type === 'tool/result' && data.message) return [data.meta === undefined ? data.message : { ...data.message, meta: data.meta }]
    return []
  })
  const ledger = rebuildLedger(messages)
  const entry = ledger.sources.find(row => row.source === 'dsh-session' && row.id === bId)
  const reads = entry ? entry.reads : []
  say(`C ledger: ${ledger.sources.length} sources, B entry ${entry ? 'found' : 'MISSING'}; reads ${reads.length}, effective (has '+'): ${reads.filter(read => read.fingerprint.includes('+')).length}`)
  say(`  reads: ${reads.slice(0, 8).map(read => `#${read.n}:${read.fingerprint.slice(0, 12)}`).join(' ')}${reads.length > 8 ? ' …' : ''}`)

  // 3. A now, against what B's basis rows recorded.
  const rows = main.flatMap(item => rowsOf(item)).filter(row => row.start === undefined)
  const wanted = new Map()
  for (const row of rows) wanted.set(`${row.source}\0${row.id}`, row)
  const aFile = readdirSync(join(dir, 'root')).find(name => name.endsWith('.jsonl'))
  say(`A file ${aFile ?? 'MISSING'}; basis rows point to ${wanted.size} object(s): ${[...wanted.values()].map(row => `${row.source}:${row.id}`).join(' ')}`)
  const pointed = [...new Set(rows.map(row => row.n))].sort((a, b) => a - b)
  say(`  A record numbers pointed at: ${pointed.join(',') || 'none'}`)
  // A now, loaded through the local plugin the way the watcher does (only fingerprints are used).
  const { Context } = await import('@deepseek-ai/cordis')
  const { localReferencePlugin } = await src('sources/local-agent/reference.ts')
  const root = join(dir, 'root')
  const ctx = new Context()
  ctx.provide('referenceLocalAgents', { preferences: { get: () => ({ enabledAgents: ['codex'], agentDirectories: {} }) }, namedRoots: () => [{ name: 'eval', path: root }],
    discoveryPolicy: () => ({ roots: [{ kind: 'codex', path: root }], scope: 'all' }), referenceDirectory: async () => ({ items: [], warnings: [] }) })
  const plugin = localReferencePlugin(ctx)
  const call = { budget: 16384, signal: new AbortController().signal, cwd: process.cwd() }
  for (const row of wanted.values()) {
    let records
    try { records = await plugin.records(row.id, call) } catch (error) { say(`  A load failed: ${error.code ?? error.message}`); continue }
    const now = new Map(records.items.map(item => [item.n, item]))
    const mine = rows.filter(r => r.source === row.source && r.id === row.id)
    const same = mine.filter(r => { const item = now.get(r.n); return item && textFingerprint(item.text) === r.fp }).length
    const gone = mine.filter(r => !now.has(r.n)).length
    const beyond = records.items.filter(item => item.n > Math.max(...pointed)).map(item => `#${item.n}:${item.role ?? '-'}`)
    say(`A items: ${records.items.slice(-4).map(item => `#${item.n}:${item.role ?? '-'} human=${String(item.human)}`).join(' ')}; humans after the pin: ${records.items.filter(item => item.n > 21 && item.human === true).length}`)
    say(`A now: ${records.items.length} records; basis rows ${mine.length}: unchanged ${same}, changed ${mine.length - same - gone}, gone ${gone}; records beyond the pointed ones: ${beyond.length ? beyond.join(' ') : 'none'}`)
  }

  // 4. Replay C's watcher over the real plugins (no model, no grants asked): what basis changes it computes now.
  try {
    const { Watcher } = await src('coherence/watch.ts')
    const dshSession = await src('sources/dsh-session/index.ts')
    let sessionPlugin
    const stub = { references: { defineSettings: () => ({ get: () => ({ enabled: true }) }), registerPlugin: found => { sessionPlugin = found; return () => {} } },
      get: () => ({ readSurface: async () => ({ events: bEvents }) }), on: () => {}, effect: run => run() }
    dshSession.apply(stub)
    const registry = { plugin: source => (source === 'local' ? plugin : source === 'dsh-session' ? sessionPlugin : undefined), assertPluginGranted: async (_session, found, id) => { if (found.source !== 'dsh-session') throw Object.assign(new Error('no grant'), { code: 'OUT_OF_WORLD' }) } }
    const observed = await new Watcher().observe(registry, { id: 'diag-C' }, ledger, messages, new AbortController().signal, process.cwd(), { provenance: true })
    say(`replay: observed ${observed.length}; session plugin ${sessionPlugin ? 'ok' : 'MISSING'}`)
    for (const found of observed) say(`  ${found.entry.source}: deltas ${found.report.deltas.map(delta => `#${delta.n}:${delta.kind}${delta.basis ? `(${delta.basis.length} basis, access ${delta.basis.some(change => change.cid) ? 'yes' : 'none'})` : ''}`).join(' ') || 'none'}; from ${found.report.fromVersion} to ${found.report.toVersion}`)
  } catch (error) { say(`replay failed: ${error?.message}`) }
  return { out, rows, pointed, dir }
}

async function main() {
  const dir = resolve(process.argv[2] ?? '')
  const { out: lines } = await diagnose(dir)
  console.log(lines.join('\n'))
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main()
