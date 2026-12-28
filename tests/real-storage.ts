/** DSH's own storage-domain layer over a JSON medium in memory, so tests see real schema checks and restarts. */
import { Context } from '@deepseek-ai/cordis'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'

/** Everything on "disk": unit name → tables and the global slot. */
export type StorageMedium = Record<string, { global: unknown; tables: Record<string, Record<string, unknown>> }>

const plain = <T>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value)) as T

/** A context whose storage reads and writes `medium`; open a second one on the same medium to restart. */
export function contextWithStorage(medium: StorageMedium): Context {
  const ctx = new Context()
  const backend = { kv: { async open({ name }: { name: string }) {
    const unit = medium[name] ??= { global: null, tables: {} }
    return {
      loadAll: async () => plain(unit),
      putRecord: async (table: string, key: string, value: unknown) => { (unit.tables[table] ??= {})[key] = plain(value) },
      deleteRecord: async (table: string, key: string) => { delete unit.tables[table]?.[key] },
      setGlobal: async (value: unknown) => { unit.global = plain(value) },
      close: async () => {},
    }
  } } }
  const host = { storage: { backend: { get: () => backend } }, logger: console, emit: () => undefined }
  ctx.provide('storageDomain', new DomainFacility(host as never, { backend: 'memory' } as never) as never)
  return ctx
}
