/**
 * Global object ids (cid): a short, stable, source-independent address.
 *
 * `cidOf(source, id)` is the leading bits of sha256(source NUL id) in lowercase Crockford base32.
 * Addresses extend it: `<cid>`, `<cid>#n`, `<cid>#a-b`, `<cid>@v`, and combinations such as `k7f3q9xm#20-23@2`.
 *
 * @module dsh-reference-anything/coherence/cid
 */

import { createHash } from 'node:crypto'

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'
/** Characters of a normal cid, and of one extended after a collision. */
export const CID_LENGTH = 8
export const CID_LONG_LENGTH = 10

/** The cid of one object, `length` characters (5 bits each, at most 52). */
export function cidOf(source: string, id: string, length: number = CID_LENGTH): string {
  const digest = createHash('sha256').update(`${source}\0${id}`).digest()
  let bits = 0, value = 0, out = ''
  for (const byte of digest) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5 && out.length < length) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5 }
    value &= (1 << bits) - 1
    if (out.length >= length) break
  }
  return out
}

/** Assign a cid to every object: 8 characters, 10 for each one whose short cid another object shares. Keys are `source:id`. */
export function assignCids(refs: readonly { source: string; id: string }[], hash: typeof cidOf = cidOf): Map<string, string> {
  const unique = new Map<string, { source: string; id: string }>()
  for (const ref of refs) unique.set(`${ref.source}:${ref.id}`, ref)
  const short = new Map<string, string[]>()
  for (const [key, ref] of unique) {
    const cid = hash(ref.source, ref.id, CID_LENGTH)
    short.set(cid, [...(short.get(cid) ?? []), key])
  }
  const result = new Map<string, string>()
  for (const [key, ref] of unique) {
    const cid = hash(ref.source, ref.id, CID_LENGTH)
    result.set(key, short.get(cid)!.length > 1 ? hash(ref.source, ref.id, CID_LONG_LENGTH) : cid)
  }
  return result
}

/** A parsed address. */
export interface CidRef { cid: string; from?: number; to?: number; version?: number }

const REF = /^([0-9a-hjkmnp-tv-z]{8}|[0-9a-hjkmnp-tv-z]{10})(?:#(\d+)(?:-(\d+))?)?(?:@(\d+))?$/

/** Parse an address; undefined when it is not one. `#n` gives from = to = n. */
export function parseRef(text: string): CidRef | undefined {
  const match = REF.exec(text.trim())
  if (!match) return undefined
  const [, cid, a, b, v] = match
  const from = a === undefined ? undefined : Number(a)
  const to = b === undefined ? from : Number(b)
  if (from !== undefined && (from < 1 || to! < from)) return undefined
  if (v !== undefined && Number(v) < 1) return undefined
  return { cid: cid!, ...(from !== undefined ? { from, to: to! } : {}), ...(v !== undefined ? { version: Number(v) } : {}) }
}

/** The address text of parts; the inverse of {@link parseRef}. */
export function formatRef(parts: CidRef): string {
  const range = parts.from === undefined ? '' : parts.to === undefined || parts.to === parts.from ? `#${parts.from}` : `#${parts.from}-${parts.to}`
  return `${parts.cid}${range}${parts.version === undefined ? '' : `@${parts.version}`}`
}
