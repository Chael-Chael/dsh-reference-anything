/** Which settings the user changed, so everything else can follow a newer default. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

/** One changed value; `value` is absent when the user removed something a default holds. */
export const settingsChangeSchema = z.object({ path: z.array(z.string()), value: z.unknown().optional() })
export type SettingsChange = z.infer<typeof settingsChangeSchema>
type SettingsPath = readonly string[]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function at(value: unknown, path: SettingsPath): unknown {
  return path.reduce<unknown>((current, key) => isRecord(current) ? current[key] : undefined, value)
}

/**
 * List what differs from the defaults. Objects are compared key by key; lists and
 * plain values are one unit each.
 * @param value - complete settings.
 * @param defaults - what counts as unchanged. One entry for a new save. For a record saved
 *   whole by an older version also that version's defaults, because it cannot tell them from a choice.
 * @param together - values that only mean something as a set (the menu order): one changed, all kept.
 */
export function settingsChanges(value: unknown, defaults: readonly unknown[], together: readonly SettingsPath[] = []): SettingsChange[] {
  const changes: SettingsChange[] = []
  const grouped = new Set(together.map(path => path.join('\0')))
  const walk = (path: string[], current: unknown, bases: readonly unknown[]): void => {
    if (grouped.has(path.join('\0')) && path.length) return
    const objects = bases.filter(isRecord)
    if (!isRecord(current) || !objects.length) {
      if (!bases.some(base => isDeepStrictEqual(base, current))) changes.push({ path, value: current })
      return
    }
    for (const [key, child] of Object.entries(current)) {
      if (child !== undefined) walk([...path, key], child, objects.map(base => base[key]))
    }
    for (const [key, child] of Object.entries(objects[0]!)) {
      if (child !== undefined && current[key] === undefined) changes.push({ path: [...path, key] })
    }
  }
  walk([], value, defaults)
  if (together.length && !defaults.some(base => together.every(path => isDeepStrictEqual(at(base, path), at(value, path))))) {
    changes.push(...together.map(path => ({ path: [...path], value: at(value, path) })))
  }
  return changes
}

/** Put changes back on top of defaults, without touching either. */
export function applySettingsChanges(defaults: unknown, changes: readonly SettingsChange[]): unknown {
  let result: unknown = structuredClone(defaults)
  for (const { path, value } of changes) {
    if (!path.length) { result = structuredClone(value); continue }
    if (!isRecord(result)) result = {}
    let target = result as Record<string, unknown>
    for (const key of path.slice(0, -1)) {
      // `defineProperty` below and this own-key check keep a stored `__proto__` key plain data.
      const next = Object.hasOwn(target, key) ? target[key] : undefined
      if (isRecord(next)) { target = next; continue }
      const created: Record<string, unknown> = {}
      Object.defineProperty(target, key, { value: created, enumerable: true, configurable: true, writable: true })
      target = created
    }
    const last = path.at(-1)!
    if (value === undefined) delete target[last]
    else Object.defineProperty(target, last, { value: structuredClone(value), enumerable: true, configurable: true, writable: true })
  }
  return result
}
