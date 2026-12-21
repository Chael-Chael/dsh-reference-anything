/**
 * The send-time preview of an `@` mention: every person's own words, a short
 * directory of what is left out, and the newest content, in blocks that do not move.
 *
 * What a reader gets of a long conversation is not "the newest records that
 * fit". That reaches only the end and slides by one record every time the
 * source grows, so every byte of it changes. Instead:
 *
 * 1. **Overview.** The newest compaction summary, when the source has one, is
 *    the first record of `content`; at most a quarter of the budget, the rest is read on demand.
 * 2. **Every person's words.** Records a person wrote (up to half the budget,
 *    the newest first when there are more), by the source's own
 *    structure (`human`; a source with no such signal at all falls back to
 *    role `user`). They are a small share of the bytes and hold most of the
 *    requests and corrections, so they are chosen first and the directory
 *    only gets what is left.
 * 3. **Directory.** One line per block of {@link BLOCK} records the newest part
 *    leaves out, e.g. `第 1–8 条：用户 3、助手 5`: which records exist and who
 *    wrote them, so what is missing can be asked for. It runs in whole blocks
 *    from the first record, capped at {@link DIRECTORY_BYTES} whatever the
 *    budget is, so two readers' directories are the same text up to where the
 *    larger budget's ends. Left out when the preview already shows every record.
 * 4. **Newest content.** From record 1 every {@link BLOCK} records form a
 *    block; the newest blocks that fit, the last one possibly short. The budget
 *    decides how many blocks, never what is inside one. Tool output and
 *    reasoning are not records of the main stream and are not shown.
 *
 * The model sees `content` (overview, people's words and newest blocks in record
 * order), then `directory`, then `shown`. `shown` then says which records the newest part covers and how many the
 * source has: "第 x 到 y 条，共 N 条". Records of the source's unfinished turn (`pendingFrom`) carry the state
 * `进行中`, so a reader does not take a half-made guess for a conclusion. Nothing here looks at what a record
 * says: it is positions, roles and the source's own `human` flag. Output is
 * deterministic.
 *
 * @module dsh-reference-anything/preview
 */

import { PENDING_STATE, withProvenance, type PreviewIndexBlock, type ReferencePreview, type ReferenceTextItem, type ReferenceDocItem } from './reference-source.ts'

/** Records per block. Eight keeps a block to a few hundred bytes of typical dialogue and a source's last block short. */
export const BLOCK = 8
/** Most bytes the directory takes, whatever the budget. */
export const DIRECTORY_BYTES = 2048
/** Longest summary shown as the overview, in code points; a longer one is cut and read on demand. */
export const SUMMARY_CHARS = 3000

/** What a preview is made from. */
export interface PreviewInput {
  readonly source: string
  readonly id: string
  readonly title: string
  readonly items: readonly ReferenceDocItem[]
  /** Records (1-based) that carry child objects. */
  readonly marked: ReadonlySet<number>
  readonly notice?: { readonly notice?: string }
  /** 1-based first record of the source's turn that has not finished; its records carry the `进行中` state. Absent when finished or unknown. */
  readonly pendingFrom?: number
  /** Also fill `index`, `newest` and `running`. */
  readonly structured?: boolean
  readonly budget: number
  /** Bytes the host would spend on a preview; must not exceed `budget`. */
  readonly measure: (preview: ReferencePreview) => number
  /** Raised when even the metadata cannot fit. */
  readonly tooSmall: () => never
}

const utf8 = (text: string): number => new TextEncoder().encode(text).length

const ROLE_NAMES: Readonly<Record<string, string>> = { user: '用户', assistant: '助手', summary: '摘要', document: '文档' }
/** One directory line: the records `from`–`to` (1-based) and how many each role wrote (user, assistant, summary, document, then others by first appearance). */
export function directoryLine(from: number, to: number, roles: readonly (string | undefined)[]): string {
  const counts = new Map<string, number>()
  for (const role of roles) { const name = role === undefined ? '其他' : ROLE_NAMES[role] ?? role; counts.set(name, (counts.get(name) ?? 0) + 1) }
  const order = (name: string): number => { const at = Object.values(ROLE_NAMES).indexOf(name); return at < 0 ? 99 : at }
  return `第 ${from}–${to} 条：${[...counts].sort((x, y) => order(x[0]) - order(y[0])).map(([name, count]) => `${name} ${count}`).join('、')}`
}

/** The directory blocks `blocks` whole blocks from the first record, as objects: the same blocks {@link directoryOf} lists. */
export function indexOf(items: readonly ReferenceDocItem[], blocks: number): PreviewIndexBlock[] {
  return Array.from({ length: blocks }, (_, k) => {
    const from = k * BLOCK, to = Math.min(items.length, from + BLOCK)
    const counts: Record<string, number> = { user: 0, assistant: 0 }
    for (const item of items.slice(from, to)) { const role = item.role ?? 'other'; counts[role] = (counts[role] ?? 0) + 1 }
    return { from: from + 1, to, ...counts } as PreviewIndexBlock
  })
}

/** Which records a person wrote: the source's flag when it gives one for any record, else role `user`. */
export function humanIndexes(items: readonly ReferenceDocItem[]): number[] {
  const flagged = items.some(item => item.human !== undefined)
  return items.flatMap((item, index) => (flagged ? item.human === true : item.role === 'user') ? [index] : [])
}

/** The directory of the blocks before `before` (a record index at a block boundary): one line per whole block from the first record, as many as {@link DIRECTORY_BYTES} (or the smaller `cap` a tight budget leaves) allows. */
export function directoryOf(items: readonly ReferenceDocItem[], before: number = items.length, cap: number = DIRECTORY_BYTES): string[] {
  if (cap <= 0) return []
  const lines: string[] = []
  let bytes = 0
  for (let start = 0; start < before; start += BLOCK) {
    const end = Math.min(before, start + BLOCK)
    const line = directoryLine(start + 1, end, items.slice(start, end).map(item => item.role))
    // Whatever the budget, the cap is the same, so the directory is the same wherever it is cut.
    if (bytes + utf8(line) + 4 > Math.min(cap, DIRECTORY_BYTES)) { lines.push(`…目录到第 ${start} 条为止`); return lines }
    lines.push(line)
    bytes += utf8(line) + 4
  }
  return lines
}

/** Build the preview that fits `budget`. */
export function buildPreview(input: PreviewInput): ReferencePreview {
  const { items, marked, budget, measure } = input
  const total = items.length
  const record = (index: number, text?: string): ReferenceTextItem => withProvenance({ n: index + 1, ...(items[index]!.role ? { role: items[index]!.role } : {}),
    text: text ?? items[index]!.text, ...(marked.has(index + 1) ? { children: true as const } : {}),
    ...(input.pendingFrom !== undefined && index + 1 >= input.pendingFrom ? { state: PENDING_STATE } : {}) }, text === undefined ? items[index]!.provenance : undefined)
  // A record cut short carries `offset: 0`, so the ledger holds it as the fragment it is and not as the whole record.
  const cut = (index: number, length: number): ReferenceTextItem => ({ ...record(index, Array.from(items[index]!.text).slice(0, length).join('')), offset: 0 })
  const structure = (shape: { directory?: readonly string[]; shown?: string }) => {
    const listed = (shape.directory ?? []).filter(line => !line.startsWith('…')).length
    const range = shape.shown ? /(\d+) 到 (\d+) 条/u.exec(shape.shown) : null
    return { ...listed ? { index: indexOf(items, listed) } : {}, ...range ? { newest: { from: Number(range[1]), to: Number(range[2]) } } : {},
      ...input.pendingFrom !== undefined ? { running: true as const } : {} }
  }
  const compose = (shape: { overview?: ReferenceTextItem; directory?: readonly string[]; indexes: readonly number[]; shown?: string; head?: ReferenceTextItem }): ReferencePreview => {
    const content = [...shape.overview ? [shape.overview] : [], ...shape.head ? [shape.head] : [], ...shape.indexes.map(index => record(index))]
    return { source: input.source, id: input.id, title: input.title, total, content,
      ...(shape.directory?.length ? { directory: [...shape.directory] } : {}),
      ...(shape.shown ? { shown: shape.shown } : {}), ...input.structured ? structure(shape) : {}, ...input.notice }
  }
  const fits = (preview: ReferencePreview): boolean => measure(preview) <= budget
  if (!fits(compose({ indexes: [] }))) input.tooSmall()
  if (!total) return compose({ indexes: [] })

  // Everything fits: show it all, no directory needed.
  const all = items.map((_, index) => index)
  const summaryIndex = items.findLastIndex(item => item.role === 'summary')
  const wholeRange = `第 1 到 ${total} 条，共 ${total} 条`
  const whole = compose({ indexes: all, shown: wholeRange })
  if (fits(whole)) return whole

  const humans = humanIndexes(items).filter(index => index !== summaryIndex)
  const overview = (): ReferenceTextItem | undefined => {
    if (summaryIndex < 0) return undefined
    const chars = Array.from(items[summaryIndex]!.text)
    return chars.length > SUMMARY_CHARS ? cut(summaryIndex, SUMMARY_CHARS) : record(summaryIndex)
  }
  // The overview never takes more than a quarter of the budget: the persons' words come before it.
  const overviewItem = ((): ReferenceTextItem | undefined => {
    const whole = overview()
    if (!whole || measure(compose({ overview: whole, indexes: [] })) <= budget / 4) return whole
    let low = 0, high = Math.min(SUMMARY_CHARS, Array.from(items[summaryIndex]!.text).length) - 1
    while (low < high) { const mid = Math.ceil((low + high) / 2); if (measure(compose({ overview: cut(summaryIndex, mid), indexes: [] })) <= budget / 4) low = mid; else high = mid - 1 }
    return low > 0 ? cut(summaryIndex, low) : undefined
  })()
  const rangeFrom = (from: number) => `第 ${from + 1} 到 ${total} 条，共 ${total} 条`
  /** Blocks before `start` are the ones the newest part leaves out, so they are what the directory lists. */
  const directoryBefore = (start: number, cap: number): readonly string[] => directoryOf(items, start, cap)

  /**
   * The newest blocks, newest first, that fit on top of what is already chosen (the directory of what they leave out
   * and the `shown` range counted in); their records in order and where they start.
   */
  const newest = (base: { overview?: ReferenceTextItem; indexes: readonly number[] }, dirCap: number): { indexes: number[]; from: number; directory: readonly string[] } | undefined => {
    const taken = new Set(base.indexes)
    let chosen: number[] = [], from = total
    for (let start = Math.floor((total - 1) / BLOCK) * BLOCK; start >= 0; start -= BLOCK) {
      const block = Array.from({ length: Math.min(BLOCK, total - start) }, (_, k) => start + k).filter(index => !taken.has(index))
      const trial = [...block, ...chosen]
      const merged = [...taken, ...trial].sort((a, b) => a - b)
      const listed = directoryBefore(start, dirCap)
      if (!fits(compose({ ...base, ...listed.length ? { directory: listed } : {}, indexes: merged, shown: rangeFrom(start) }))) break
      chosen = trial; from = start
    }
    return chosen.length || from < total ? { indexes: chosen, from, directory: directoryBefore(from, dirCap) } : undefined
  }

  /** The persons' words, newest first, within half the budget (the overview not counted), minus `drop` more from the old end. */
  const keptHumans = (drop: number): number[] => {
    let low = 0, high = humans.length
    while (low < high) { // the fewest records dropped from the old end that leaves them within half; bytes only grow with more records
      const mid = Math.floor((low + high) / 2)
      if (measure(compose({ indexes: humans.slice(mid) })) <= budget / 2) high = mid; else low = mid + 1
    }
    return humans.slice(Math.min(humans.length, low + drop))
  }
  const arrange = (dirCap: number, drop = 0, summary: ReferenceTextItem | undefined = overviewItem) => {
    const base = { ...summary ? { overview: summary } : {}, indexes: [] as number[] }
    const shaped = { ...base, indexes: keptHumans(drop) }
    if (!fits(compose(shaped))) return undefined
    const picked = newest(shaped, dirCap)
    if (!picked || picked.from >= total) return undefined
    const indexes = [...new Set([...shaped.indexes, ...picked.indexes])].sort((a, b) => a - b)
    return compose({ ...shaped, ...picked.directory.length ? { directory: picked.directory } : {}, indexes, shown: rangeFrom(picked.from) })
  }
  /** The largest `n` in `[0, max]` for which `ok(n)` holds, when it holds for 0 and fewer is always easier; undefined when not even 0 works. */
  const largest = <T>(max: number, ok: (n: number) => T | undefined): T | undefined => {
    let best = ok(0)
    if (best === undefined) return undefined
    let low = 0, high = max
    while (low < high) { const mid = Math.ceil((low + high) / 2); const found = ok(mid); if (found !== undefined) { low = mid; best = found } else high = mid - 1 }
    return best
  }

  // Preferred: the directory in full. A tight budget gives up, in this order, directory lines, then the oldest persons' words
  // (so the newest block still fits), then the overview's length; whatever blocks are shown keep their alignment.
  const roomy = arrange(DIRECTORY_BYTES)
  if (roomy) return roomy
  const lessDirectory = largest(DIRECTORY_BYTES, cap => arrange(cap))
  if (lessDirectory) return lessDirectory
  // No whole block fits beside the persons' words. Their words come first: keep them and add the newest records one by one
  // (no block alignment, no directory) rather than give words up for a block.
  const peopleFirst = (summary: ReferenceTextItem | undefined): ReferencePreview | undefined => {
    const base = { ...summary ? { overview: summary } : {}, indexes: keptHumans(0) }
    if (!fits(compose(base))) return undefined
    let tail: number[] = []
    for (let index = total - 1; index >= 0; index--) {
      if (base.indexes.includes(index)) continue
      if (!fits(compose({ ...base, indexes: [...base.indexes, index, ...tail].sort((x, y) => x - y), shown: rangeFrom(index) }))) break
      tail = [index, ...tail]
    }
    return tail.length ? compose({ ...base, indexes: [...base.indexes, ...tail].sort((x, y) => x - y), shown: rangeFrom(tail[0]!) }) : undefined
  }
  const withPeople = peopleFirst(overviewItem)
  if (withPeople) return withPeople
  // No directory at all and still no block: drop persons' words from the old end, as few as it takes.
  const fewerHumans = (summary: ReferenceTextItem | undefined): ReferencePreview | undefined => {
    let low = 0, high = humans.length
    if (arrange(0, high, summary) === undefined) return undefined
    while (low < high) { const mid = Math.floor((low + high) / 2); if (arrange(0, mid, summary)) high = mid; else low = mid + 1 }
    return largest(DIRECTORY_BYTES, cap => arrange(cap, low, summary))
  }
  const lessHumans = fewerHumans(overviewItem)
  if (lessHumans) return lessHumans
  // The overview itself is what does not fit: a shorter beginning of it, then none.
  if (overviewItem) {
    let low = 0, high = Math.min(SUMMARY_CHARS, Array.from(items[summaryIndex]!.text).length)
    while (low < high) { const mid = Math.ceil((low + high) / 2); if (fewerHumans(mid > 0 ? cut(summaryIndex, mid) : undefined)) low = mid; else high = mid - 1 }
    const shorter = fewerHumans(low > 0 ? cut(summaryIndex, low) : undefined)
    if (shorter) return shorter
  }

  // Not even the last block fits: the newest records one by one, then the newest record's beginning; with the overview when it
  // leaves room for that, without it when it does not.
  const lastResort = (summary: ReferenceTextItem | undefined): ReferencePreview | undefined => {
    const base = { ...summary ? { overview: summary } : {}, indexes: [] as number[] }
    if (!fits(compose(base))) return undefined
    let tail: number[] = []
    for (let index = total - 1; index >= 0; index--) {
      if (!fits(compose({ ...base, indexes: [index, ...tail], shown: rangeFrom(index) }))) break
      tail = [index, ...tail]
    }
    if (tail.length) return compose({ ...base, indexes: tail, shown: rangeFrom(tail[0]!) })
    // The newest record alone is too long: show its beginning, the model reads the rest.
    const last = total - 1
    let low = 0, high = Array.from(items[last]!.text).length - 1
    const withHead = (size: number) => compose({ ...base, indexes: [], head: cut(last, size), shown: rangeFrom(last) })
    while (low < high) { const mid = Math.ceil((low + high) / 2); if (fits(withHead(mid))) low = mid; else high = mid - 1 }
    return low > 0 && fits(withHead(low)) ? withHead(low) : undefined
  }
  const squeezed = lastResort(overviewItem) ?? (overviewItem ? lastResort(undefined) : undefined)
  if (squeezed) return squeezed
  // Nothing of the content fits: the metadata alone, with the count when that fits too.
  const counted = compose({ indexes: [], shown: `共 ${total} 条` })
  return fits(counted) ? counted : compose({ indexes: [] })
}
