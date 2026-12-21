import { describe, expect, it } from 'vitest'
import { BLOCK, DIRECTORY_BYTES, directoryLine, humanIndexes } from '../src/preview.ts'
import { defineReferenceSource, referenceBytes, renderReferenceResult, type ReferenceDocItem, type ReferencePreview } from '../src/reference-source.ts'

const signal = new AbortController().signal
const call = { budget: 16_384, signal, cwd: process.cwd() }

/** A conversation of `count` records: every fifth is a person's, the rest are the assistant's; each is a few hundred bytes. */
function dialogue(count: number, extra: Partial<Record<number, ReferenceDocItem>> = {}): ReferenceDocItem[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1
    return extra[n] ?? (n % 5 === 1
      ? { role: 'user' as const, human: true, text: `第 ${n} 条，用户要求：把预算表第 ${n} 行改成按季度汇总。` }
      : { role: 'assistant' as const, text: `第 ${n} 条，助手回复：${'已处理该行并核对合计。'.repeat(12)}` })
  })
}

async function previewOf(items: readonly ReferenceDocItem[], budget: number): Promise<ReferencePreview> {
  const plugin = defineReferenceSource({ source: 'notes', async load() { return { title: '预算', content: items } } })
  return plugin.preview!('doc', budget, call, referenceBytes)
}

const ns = (preview: ReferencePreview) => preview.content.map(item => item.n)

describe('structured preview', () => {
  const structured = (items: readonly ReferenceDocItem[], budget: number, pendingFrom?: number) => defineReferenceSource({ source: 'notes',
    async load() { return { title: 'Budget', content: items, ...(pendingFrom ? { pendingFrom } : {}) } } }).preview!('doc', budget, { ...call, structured: true }, referenceBytes)

  it('gives the directory blocks as objects and the newest range as numbers', async () => {
    const items = dialogue(100)
    const preview = await structured(items, 8000)
    const from = Number(/^第 (\d+) /u.exec(preview.shown!)![1])
    expect(preview.newest).toEqual({ from, to: 100 })
    expect(preview.index![0]).toEqual({ from: 1, to: 8, user: 2, assistant: 6 })
    expect(preview.index!.length).toBe(preview.directory!.filter(line => !line.startsWith('…')).length)
    expect(preview.index!.every((block, k) => block.from === k * BLOCK + 1 && block.to === (k + 1) * BLOCK)).toBe(true)
    expect(preview.running).toBeUndefined()
  })

  it('marks an unfinished turn, and a whole short source has no index', async () => {
    const preview = await structured(dialogue(6), 16_384, 5)
    expect(preview.index).toBeUndefined()
    expect(preview.newest).toEqual({ from: 1, to: 6 })
    expect(preview.running).toBe(true)
  })

  it('leaves the legacy preview without these fields', async () => {
    const preview = await previewOf(dialogue(100), 8000)
    expect(preview).not.toHaveProperty('index')
    expect(preview).not.toHaveProperty('newest')
  })
})

describe('three-part preview', () => {
  const items = dialogue(100)

  it('is a directory, every person\'s words and the newest blocks, and says what it covers', async () => {
    const preview = await previewOf(items, 8000)
    expect(referenceBytes(preview)).toBeLessThanOrEqual(8000)
    expect(preview.total).toBe(100)
    // Directory: one line per block of records, how many each role wrote; a person's records are counted too and also follow in full.
    expect(preview.directory![0]).toBe('第 1–8 条：用户 2、助手 6')
    expect(preview.directory![0]).toBe(directoryLine(1, 8, items.slice(0, 8).map(item => item.role)))
    expect(preview.directory!.every(line => /^第 \d+–\d+ 条：/u.test(line) || line.startsWith('…'))).toBe(true)
    expect(preview.directory!.length).toBeLessThanOrEqual(Math.floor(((Number(/^第 (\d+) /u.exec(preview.shown!)![1]) - 1)) / BLOCK) + 1)
    // The model sees the people's words (content) before the directory.
    const rendered = renderReferenceResult({ references: [preview] })
    expect(rendered.indexOf('"content"')).toBeLessThan(rendered.indexOf('"directory"'))
    // Every person's words, outside the newest part too.
    const people = humanIndexes(items).map(index => index + 1)
    expect(people).toHaveLength(20)
    for (const n of people) expect(ns(preview)).toContain(n)
    // The newest part is whole blocks counted from record 1, ending at the last record.
    const shown = /^第 (\d+) 到 100 条，共 100 条$/u.exec(preview.shown!)
    expect(shown).not.toBeNull()
    const from = Number(shown![1])
    expect((from - 1) % BLOCK).toBe(0)
    for (let n = from; n <= 100; n++) expect(ns(preview)).toContain(n)
    expect(ns(preview).filter(n => n < from).every(n => people.includes(n))).toBe(true)
    // The rendering the model sees carries the same words.
    expect(renderReferenceResult({ references: [preview] })).toContain('第 100 条，助手回复')
  })

  it('shows a short source whole, without a directory', async () => {
    const preview = await previewOf(dialogue(6), 16_384)
    expect(preview.directory).toBeUndefined()
    expect(ns(preview)).toEqual([1, 2, 3, 4, 5, 6])
    expect(preview.shown).toBe('第 1 到 6 条，共 6 条')
  })

  it('puts the newest summary first as the overview', async () => {
    const withSummary = dialogue(100, { 3: { role: 'summary', text: '较早的摘要' }, 41: { role: 'summary', text: '这是最新一层摘要' } })
    const preview = await previewOf(withSummary, 8000)
    expect(preview.content[0]).toMatchObject({ n: 41, role: 'summary', text: '这是最新一层摘要' })
    expect(ns(preview).filter(n => n === 41)).toHaveLength(1)
    // The older summary is only a count in the directory.
    expect(preview.directory![0]).toBe('第 1–8 条：用户 2、助手 5、摘要 1')
  })

  it('knows a person by the source\'s own flag, and by role only when the source gives no flag at all', async () => {
    const injected = dialogue(100, { 10: { role: 'user', human: false, text: '注入的环境说明' } })
    const flagged = await previewOf(injected, 8000)
    expect(ns(flagged)).not.toContain(10)
    expect(flagged.directory!.includes('第 9–16 条：用户 3、助手 5')).toBe(true)
    const unflagged = dialogue(100).map(({ human: _human, ...item }) => item)
    const byRole = await previewOf(unflagged, 8000)
    expect(ns(byRole)).toEqual(expect.arrayContaining(humanIndexes(unflagged).map(index => index + 1)))
    expect(humanIndexes(unflagged)).toHaveLength(20)
  })

  it('is deterministic', async () => {
    const one = await previewOf(items, 8000), two = await previewOf(items, 8000)
    expect(renderReferenceResult(one)).toBe(renderReferenceResult(two))
  })

  it('keeps the directory to a fixed size, in whole blocks, whoever asks', async () => {
    const long = dialogue(4000)
    const a = await previewOf(long, 16_384), b = await previewOf(long, 12_000)
    expect(a.directory).toEqual(b.directory)
    expect(new TextEncoder().encode(a.directory!.join('\n')).length).toBeLessThanOrEqual(DIRECTORY_BYTES + 200)
    expect(a.directory!.at(-1)).toMatch(/^…目录到第 \d+ 条为止$/u)
    expect((Number(/第 (\d+) 条为止/u.exec(a.directory!.at(-1)!)![1]) % BLOCK)).toBe(0)
  })
})

describe('blocks do not move', () => {
  const items = dialogue(100)
  /** The records of a preview's newest part, each as the text the model sees. */
  const blocks = (preview: ReferencePreview, from: number) => preview.content.filter(item => item.n >= from).map(item => JSON.stringify(item))

  it('two budgets on one version differ only in how many blocks: what is shared is byte for byte the same', async () => {
    const small = await previewOf(items, 6000), large = await previewOf(items, 12_000)
    // The directory lists what the newest part leaves out, so the larger budget's is the same text as far as it goes.
    const lines = (preview: ReferencePreview) => preview.directory!.filter(line => !line.startsWith('…'))
    expect(lines(small).slice(0, lines(large).length)).toEqual(lines(large))
    const fromOf = (preview: ReferencePreview) => Number(/^第 (\d+) /u.exec(preview.shown!)![1])
    expect(fromOf(small)).toBeGreaterThan(fromOf(large))
    // Every block the small budget shows is in the large one, unchanged.
    expect(blocks(large, fromOf(small))).toEqual(blocks(small, fromOf(small)))
    // Blocks begin where record 1 says, not where the budget ended.
    expect((fromOf(small) - 1) % BLOCK).toBe(0)
    expect((fromOf(large) - 1) % BLOCK).toBe(0)
  })

  it('a source that grows changes only its last block', async () => {
    const before = await previewOf(dialogue(100), 12_000)
    const after = await previewOf(dialogue(101), 12_000)
    const lastBlockStart = Math.floor(100 / BLOCK) * BLOCK // records up to here belong to earlier, full blocks
    const settled = (preview: ReferencePreview) => preview.content.filter(item => item.n <= lastBlockStart).map(item => JSON.stringify(item))
    const a = settled(before), b = settled(after)
    const common = Math.min(a.length, b.length)
    expect(common).toBeGreaterThan(10)
    // Whatever both reach of the settled blocks is identical.
    expect(a.slice(-common)).toEqual(b.slice(-common))
    expect(before.directory!.slice(0, 10)).toEqual(after.directory!.slice(0, 10))
  })

  it('shows the count of records and that the rest can be read', async () => {
    const preview = await previewOf(items, 6000)
    expect(preview.shown).toMatch(/，共 100 条$/u)
    expect(preview.total).toBe(100)
  })
})

describe('when nothing fits', () => {
  it('falls back to the newest records one by one, then to the beginning of the newest record, always within the budget', async () => {
    const big = dialogue(100, { 100: { role: 'assistant', text: '很长的回答。'.repeat(400) } })
    for (const budget of [900, 1500, 3000]) {
      const preview = await previewOf(big, budget).catch(error => error as { code?: string })
      if (!('content' in preview)) { expect(preview.code).toBe('BUDGET_EXCEEDED'); continue }
      expect(referenceBytes(preview)).toBeLessThanOrEqual(budget)
      expect(ns(preview).at(-1)).toBe(100)
    }
    const tight = await previewOf(big, 1500)
    const last = tight.content.at(-1)!
    expect(last.n).toBe(100)
    // A cut record says so (offset 0), so the ledger holds it as a fragment and not as the whole record.
    expect(last).toMatchObject({ offset: 0 })
    expect(Array.from(last.text).length).toBeLessThan(Array.from(big[99]!.text).length)
  })

  it('refuses when even the metadata cannot fit', async () => {
    await expect(previewOf(dialogue(10), 20)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' })
  })
})

describe('the budget is a hard ceiling', () => {
  const budgets = [700, 900, 1024, 1300, 1600, 2048, 2500, 3000, 3500, 4096, 5000, 6000, 8192, 8200, 9000, 12_000, 16_384, 32_768]
  const summary = (chars: number): ReferenceDocItem => ({ role: 'summary', text: `摘要${'概述要点。'.repeat(Math.ceil(chars / 5))}` })
  const shapes: Array<[string, ReferenceDocItem[]]> = [
    ['short dialogue', dialogue(30)],
    ['long dialogue', dialogue(400)],
    ['very long dialogue', dialogue(3000)],
    ['mostly people', dialogue(200).map((item, index) => index % 2 ? { role: 'user' as const, human: true, text: `第 ${index + 1} 条，用户补充：${'要求很具体。'.repeat(20)}` } : item)],
    ['a big summary', dialogue(300, { 150: summary(2800) })],
    ['big records', dialogue(120).map((item, index) => index % 7 === 0 ? { ...item, text: `${item.text}${'扩展内容。'.repeat(200)}` } : item)],
    ['a huge newest record', dialogue(100, { 100: { role: 'assistant', text: '很长的回答。'.repeat(2000) } })],
  ]

  for (const [name, items] of shapes) {
    it(`never goes over the budget (${name})`, async () => {
      for (const budget of budgets) {
        const preview = await previewOf(items, budget).catch(error => error as { code?: string })
        if (!('content' in preview)) { expect(preview.code).toBe('BUDGET_EXCEEDED'); continue }
        expect(referenceBytes(preview), `budget ${budget}`).toBeLessThanOrEqual(budget)
        // With a directory the newest part is whole blocks counted from record 1.
        const range = preview.shown ? /^第 (\d+) 到/u.exec(preview.shown) : null
        if (preview.directory?.length && range) expect((Number(range[1]) - 1) % BLOCK, `budget ${budget}`).toBe(0)
      }
    })
  }

  it('gives up directory lines first, then the oldest people\'s words, and keeps the newest block', async () => {
    const items = dialogue(400)
    const roomy = await previewOf(items, 16_384)
    const tight = await previewOf(items, 5000)
    expect(referenceBytes(tight)).toBeLessThanOrEqual(5000)
    expect((tight.directory?.length ?? 0)).toBeLessThan(roomy.directory!.length)
    const people = humanIndexes(items).map(index => index + 1)
    const keptPeople = ns(tight).filter(n => people.includes(n))
    // The people kept are the newest ones: no gap closer to the end than a dropped one.
    expect(keptPeople).toEqual(people.slice(people.length - keptPeople.length).filter(n => keptPeople.includes(n)))
    expect(tight.shown).toMatch(/^第 \d+ 到 400 条，共 400 条$/u)
    // Blocks stay aligned while there is a directory; when no whole block fits beside the people's words, their words win and the newest records come one by one.
    if (tight.directory?.length) expect((Number(/^第 (\d+)/u.exec(tight.shown!)![1]) - 1) % BLOCK).toBe(0)
    else expect(keptPeople.length).toBeGreaterThan(0)
  })

  it('is the same bytes for the same input at every budget (deterministic degrading)', async () => {
    const items = dialogue(300, { 100: summary(2800) })
    for (const budget of [1500, 3000, 4096]) {
      const one = await previewOf(items, budget), two = await previewOf(items, budget)
      expect(renderReferenceResult(one)).toBe(renderReferenceResult(two))
    }
  })
})

describe('the unfinished turn in a preview', () => {
  const items = dialogue(30)
  const withPending = async (pendingFrom: number | undefined, budget: number) => {
    const plugin = defineReferenceSource({ source: 'notes', async load() { return { title: '预算', content: items, ...(pendingFrom ? { pendingFrom } : {}) } } })
    return plugin.preview!('doc', budget, call, referenceBytes)
  }

  it('marks every record from the turn\'s first one as 进行中, whole preview or tight budget, and nothing before it', async () => {
    for (const budget of [16_384, 3000]) {
      const preview = await withPending(26, budget)
      expect(referenceBytes(preview)).toBeLessThanOrEqual(budget)
      for (const item of preview.content) expect(item.state, `n=${item.n} budget=${budget}`).toBe(item.n >= 26 ? '进行中' : undefined)
      expect(preview.content.some(item => item.n >= 26)).toBe(true)
    }
  })

  it('carries a cut record\'s state too, and says nothing when the source has no unfinished turn', async () => {
    expect((await withPending(undefined, 16_384)).content.some(item => item.state !== undefined)).toBe(false)
    const long = [{ role: 'user' as const, human: true, text: '问' }, { role: 'assistant' as const, text: '甲'.repeat(4000) }]
    const plugin = defineReferenceSource({ source: 'notes', async load() { return { title: '预算', content: long, pendingFrom: 1 } } })
    const preview = await plugin.preview!('doc', 1200, call, referenceBytes)
    expect(preview.content.length).toBeGreaterThan(0)
    expect(preview.content.every(item => item.state === '进行中')).toBe(true)
  })

  it('is the same bytes every time', async () => {
    expect(JSON.stringify(await withPending(26, 3000))).toBe(JSON.stringify(await withPending(26, 3000)))
  })
})
