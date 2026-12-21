// Shared helpers for the handoff experiment scripts. Plain Node, no dependencies.
// Nothing here contains Concord text: the repository only holds recipes and scripts.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const REPO = resolve(HERE, '..', '..')
const N1 = 'E:/N1/06_结项任务/05_实验'
export const DEFAULTS = {
  concord: `${N1}/data/Concord`,
  generated: `${N1}/data/generated`,
  runs: `${N1}/runs`,
  profile: 'eval-coherence-dev',
  /** `provider/model` as the DSH profile names them. Dev and smoke runs use the free model only. */
  model: 'magpie/workbuddy/hy4flash-free',
  judgeBase: 'http://127.0.0.1:3425/v1',
  judgeModel: 'workbuddy/hy4flash-free',
  seed: 20261220,
}

/** `--flag value`, `--flag=value` and bare `--flag`; the rest are positionals. */
export function parseArgs(argv, booleans = []) {
  const flags = {}, rest = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) { rest.push(arg); continue }
    const eq = arg.indexOf('=')
    if (eq > 0) { flags[arg.slice(2, eq)] = arg.slice(eq + 1); continue }
    const key = arg.slice(2)
    if (booleans.includes(key) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) flags[key] = true
    else flags[key] = argv[++i]
  }
  return { flags, rest }
}

/** Whether this module is the entry point. */
export const isMain = url => !!process.argv[1] && fileURLToPath(url) === resolve(process.argv[1])
export const sha256 = text => createHash('sha256').update(text).digest('hex')
export const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
export function writeJson(path, value) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`) }
export function writeText(path, text) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }

/** JSON with sorted keys, so equal values hash equal. */
export function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`
  return JSON.stringify(value)
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
export function shuffle(items, random) {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1));[out[i], out[j]] = [out[j], out[i]] }
  return out
}

export const utf8 = text => Buffer.byteLength(text, 'utf8')
export const median = xs => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
export const quantile = (xs, q) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] }

/** KEY=VALUE lines of a .env file, without printing or exporting them. */
export function loadEnv(...files) {
  const env = {}
  for (const file of files) {
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/u)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/u.exec(line)
      if (m && !line.trimStart().startsWith('#')) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/u, '$2')
    }
  }
  return env
}

/** The recipes: cases, controls and trials, flat with their group. */
export function loadCases(path = join(HERE, 'cases.json')) {
  const doc = readJson(path)
  const all = [
    ...doc.cases.map(c => ({ ...c, group: 'case' })),
    ...doc.controls.map(c => ({ ...c, group: 'control' })),
    ...doc.trials.map(c => ({ ...c, group: 'trial' })),
  ]
  return { doc, all }
}

/** Multi-frame zstd session log to events (LESSONS L-062). */
export function unpackSession(buffer) {
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
  const starts = []
  for (let i = buffer.indexOf(magic); i >= 0; i = buffer.indexOf(magic, i + 1)) starts.push(i)
  let out = '', from = 0
  for (let k = 0; k < starts.length; k++) {
    const end = k + 1 < starts.length ? starts[k + 1] : buffer.length
    try { out += zstdDecompressSync(buffer.subarray(starts[from], end)).toString('utf8'); from = k + 1 } catch { /* false magic: extend the frame */ }
  }
  return out.split('\n').filter(Boolean).map(line => JSON.parse(line))
}

/**
 * One chat completion against an OpenAI-compatible endpoint. The key comes from
 * the environment or a .env file and is never logged. The local gateway needs none.
 */
export async function chat({ baseUrl, model, messages, keyEnv, temperature = 0, maxTokens = 1500, timeoutMs = 180000 }) {
  const env = { ...loadEnv(join(REPO, '.env'), join(HERE, '.env')), ...process.env }
  const key = keyEnv ? env[keyEnv] : undefined
  if (keyEnv && !key) throw new Error(`environment variable ${keyEnv} is not set (put it in .env, never in a script)`)
  const response = await fetch(`${baseUrl.replace(/\/$/u, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`chat ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const data = await response.json()
  return { text: data.choices?.[0]?.message?.content ?? '', usage: data.usage ?? null }
}

/** Pull the first JSON object out of a model reply. */
export function extractJson(text) {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try { return JSON.parse(text.slice(start, end + 1)) } catch { return undefined }
}

/** Hash of a preset's behaviour; documentation and bookkeeping fields do not count. */
export function presetHash(preset) {
  const { frozen: _frozen, frozenHash: _hash, description: _description, ...behaviour } = preset
  return sha256(stable(behaviour)).slice(0, 16)
}

const WORD = /[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu
/** The words of `original` that differ from `mutated` (common leading and trailing tokens stripped): the key value a patch replaces. */
export function keyValue(original, mutated) {
  const a = original.match(WORD) ?? [], b = mutated.match(WORD) ?? []
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return a.slice(head, a.length - tail).filter(token => /[\p{L}\p{N}]/u.test(token)).join(' ')
}
