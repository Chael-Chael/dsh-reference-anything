/**
 * `defineReferenceGroup`: a third-party `@` group in one call.
 *
 * The group names a Host source built with `defineReferenceSource`; the core
 * answers its menu through one generic Remote (`referenceCatalog` /
 * `referenceSearch`), caches the source's catalog, filters it on each
 * keystroke in the browser, and falls back to a debounced search when the
 * source has no complete catalog. The author writes no Remote, no debounce
 * and no cache.
 *
 * Browser-safe: no Node, no cordis.
 */
import type { InputTriggerCandidate, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ReferenceMenuItem } from '../reference-source.ts'
import { compareMatches, scoreTitle, type TitleMatch } from '../search.ts'
import { encodeReferenceUri } from '../uri-codec.ts'
import type { ReferenceRef } from '../types.ts'
import type { ReferenceGroup, ReferenceGroupOptions } from './source-registry.ts'

type CandidateIcon = Extract<NonNullable<InputTriggerCandidate['icon']>, string>

export interface ReferenceGroupDefinition {
  /** Group id: its key in the menu settings and its `id:` scope. */
  readonly id: string
  /** Name shown in the menu and the menu settings. */
  readonly label: string
  /** The Host source (`defineReferenceSource({ source })`) that answers the menu and the `reference` tool. */
  readonly source: string
  readonly order?: number
  readonly aliases?: readonly string[]
  /** Row icon; `file` by default. */
  readonly icon?: CandidateIcon
  /** How the inserted mention looks in the composer. */
  readonly appearance?: 'file' | 'folder' | 'session'
  /** Change how one row is shown; the inserted mention still uses `item.id`. */
  row?(item: ReferenceMenuItem): Partial<Pick<InputTriggerCandidate, 'name' | 'description' | 'icon'>>
}

/**
 * Rows of a complete catalog that match `query`, best first; the order the
 * Host's own title search uses (exact, prefix, word, substring, subsequence),
 * catalog order breaking ties. An empty query keeps catalog order.
 */
export function filterMenuCatalog(items: readonly ReferenceMenuItem[], query: string, limit: number): ReferenceMenuItem[] {
  const needle = query.trim()
  if (needle === '') return items.slice(0, limit)
  const hits: Array<{ item: ReferenceMenuItem; match: TitleMatch; index: number }> = []
  items.forEach((item, index) => {
    const match = scoreTitle(item.match ?? item.title, needle)
    if (match) hits.push({ item, match, index })
  })
  return hits.sort((a, b) => compareMatches(a.match, b.match) || a.index - b.index).slice(0, limit).map(hit => hit.item)
}

/** Apply the user's `alias:` scoping to a group's query; undefined when another group was named. */
export function scopedGroupQuery(query: string, groupId: string, options: { shortcuts?: Readonly<Record<string, string | readonly string[]>> }): string | undefined {
  const trimmed = query.replaceAll('：', ':').trim()
  const match = trimmed.match(/^([^@:\s/]+):(.*)$/u)
  if (!match) return trimmed
  const named = options.shortcuts?.[match[1]!.toLocaleLowerCase()]
  if (named === undefined) return trimmed
  const ours = typeof named === 'string' ? named === groupId : named.includes(groupId)
  return ours ? (match[2] ?? '').trim() : undefined
}

/** The text a browser group inserts for a picked item. */
export function formatReferenceMention(ref: ReferenceRef, label: string): string {
  const escaped = label.replace(/[\\\]]/gu, match => `\\${match}`)
  return `@[${escaped}](${encodeReferenceUri(ref)})`
}

function formatDate(updatedAt: number | undefined): string | undefined {
  if (updatedAt === undefined || !Number.isFinite(updatedAt)) return undefined
  return new Date(updatedAt).toISOString().slice(0, 10)
}

/** Build an `@` group that reads `definition.source` through the core's menu engine. */
export function defineReferenceGroup(definition: ReferenceGroupDefinition): ReferenceGroup {
  const { id, label, source } = definition
  const appearance = definition.appearance ?? 'file'
  return {
    id, label, hostSource: source,
    ...(definition.order === undefined ? {} : { order: definition.order }),
    ...(definition.aliases ? { aliases: definition.aliases } : {}),
    create(options: ReferenceGroupOptions): InputTriggerSource {
      return {
        trigger: '@', name: label, order: options.order,
        async candidates(_session, { query, quoted, signal }) {
          if (quoted === true || !options.references) return []
          const scoped = scopedGroupQuery(query, id, options)
          if (scoped === undefined) return []
          const rows = await options.references.find(source, scoped, options.maxCandidates, signal)
          return rows.map((item): InputTriggerCandidate => {
            const date = formatDate(item.updatedAt)
            const description = [item.subtitle, date].filter(Boolean).join(' · ')
            return {
              name: item.title.trim() || item.id,
              ...(description ? { description } : {}),
              icon: definition.icon ?? 'file',
              ...definition.row?.(item),
              value: item.id,
            }
          })
        },
        onPick({ candidate }) {
          const mention = formatReferenceMention({ source, id: String(candidate.value) }, candidate.name)
          return { insert: { source: label, ref: mention, label: candidate.name, appearance, clipboardText: mention } }
        },
        codec: { clipboardText: ref => ref, serialize: ref => Promise.resolve(ref) },
      }
    },
  }
}
