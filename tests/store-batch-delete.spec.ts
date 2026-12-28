import { describe, expect, it } from 'vitest'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { ConversationStore, type ProviderConversationRow, type ProviderTurnRow } from '../src/store/store.ts'
import type { referenceAnythingDomainSpec, SettingsRecord } from '../src/store/spec.ts'

/** In-memory domain that counts writes, as each one rewrites the whole file on the JSON backend. */
function setup(batch: boolean) {
  const writes: string[] = []
  const control: { fail?: (write: string) => Error | undefined } = {}
  const write = (name: string) => { const error = control.fail?.(name); if (error) throw error; writes.push(name) }
  const tables = new Map<string, unknown>()
  const table = (name: string) => {
    if (!tables.has(name)) {
      const data = new Map<string, unknown>()
      tables.set(name, {
        get: (key: string) => data.get(key), entries: () => [...data.entries()][Symbol.iterator](), keys: () => [...data.keys()][Symbol.iterator](), get size() { return data.size },
        put: async (key: string, value: unknown) => { write(`${name}.put`); data.set(key, value) },
        delete: async (key: string) => { write(`${name}.delete`); return data.delete(key) },
        ...(batch ? { deleteMany: async (keys: readonly string[]) => { write(`${name}.deleteMany`); return keys.filter(key => data.delete(key)).length } } : {}),
      })
    }
    return tables.get(name)
  }
  let settings = {} as SettingsRecord
  const domain = { name: 'x', table, global: { get: () => settings, set: async (value: SettingsRecord) => { settings = value } }, close: async () => {} } as unknown as Domain<typeof referenceAnythingDomainSpec>
  return { store: new ConversationStore(domain), writes, control }
}

const row = (id: number, provider: ProviderConversationRow['provider'] = 'chatgpt'): ProviderConversationRow => ({
  provider, accountScope: '', id: `c${id}`, title: `Chat ${id}`, url: '', createdAt: '', updatedAt: new Date(Date.UTC(2026, 0, 1 + id)).toISOString(), messageCount: 1, cursor: '', partial: false,
})
const turns = (id: number): ProviderTurnRow[] => [{ conversationId: `c${id}`, ordinal: 0, messageId: 'm', parentId: '', branchId: '', activeBranch: true, role: 'user', text: `body ${id}`,
  createdAt: '', partial: false, attachmentsJson: JSON.stringify([{ id: 'a', name: 'a.png', kind: 'image' }]) }]

async function filled(batch: boolean, count = 40) {
  const fixture = setup(batch)
  for (let id = 0; id < count; id++) await fixture.store.commitRevision(await fixture.store.putConversation(row(id, id % 4 ? 'chatgpt' : 'claude'), 'scope'), turns(id))
  fixture.writes.length = 0
  return fixture
}
const sizes = (store: ConversationStore) => [store.conversations.size, store.revisions.size, store.chunks.size, store.attachments.size]

describe('deleting many conversations', () => {
  it('takes one write per table on a host with deleteMany', async () => {
    const { store, writes } = await filled(true)
    expect(await store.removeProvider('chatgpt')).toBe(30)
    expect(writes).toEqual(['conversations.deleteMany', 'attachments.deleteMany', 'turn_chunks.deleteMany', 'revisions.deleteMany'])
    expect(sizes(store)).toEqual([10, 10, 10, 10])
    expect(store.list('', undefined, 50).every(({ row }) => row.provider === 'claude')).toBe(true)
  })

  it('keeps the per-record path, with the same result, on an older host', async () => {
    const { store, writes } = await filled(false)
    expect(await store.removeProvider('chatgpt')).toBe(30)
    expect(sizes(store)).toEqual([10, 10, 10, 10])
    expect(new Set(writes)).toEqual(new Set(['turn_chunks.delete', 'revisions.delete', 'attachments.delete', 'conversations.delete']))
  })

  it.each([true, false])('removes only what is older than the cutoff (batch %s)', async (batch) => {
    const { store } = await filled(batch)
    expect(await store.removeOlderThan(10, Date.UTC(2026, 0, 31))).toBe(20)
    expect(sizes(store)).toEqual([20, 20, 20, 20])
  })

  it('writes nothing when nothing matches', async () => {
    const { store, writes } = await filled(true)
    expect(await store.removeRemoteMissing()).toBe(0)
    expect(writes).toEqual([])
  })

  it.each(['attachments.deleteMany', 'turn_chunks.deleteMany', 'revisions.deleteMany'])('leaves no dangling conversation when %s fails, and the next start cleans up', async (failing) => {
    const { store, control } = await filled(true)
    control.fail = write => write === failing ? new Error('disk full') : undefined
    await expect(store.removeProvider('chatgpt')).rejects.toThrow('disk full')
    for (const { key } of store.list('', undefined, 50)) expect(store.read(key, { limit: 1 }).body).toMatchObject({ totalTurns: 1 })
    expect(store.conversations.size).toBe(10)
    delete control.fail
    await store.collectExpired()
    expect(sizes(store)).toEqual([10, 10, 10, 10])
  })

  it('drops every stored body in one write per table when switching to metadata only', async () => {
    const { store, writes } = await filled(true)
    await store.clearMirrorContent()
    expect(writes.filter(write => write.endsWith('deleteMany'))).toHaveLength(3)
    expect(sizes(store)).toEqual([40, 0, 0, 0])
    expect([...store.conversations.entries()].every(([, record]) => record.currentRevision === undefined)).toBe(true)
  })

  it.runIf(process.platform === 'win32')('retries a batch while another program holds the file', async () => {
    const { store, control } = await filled(true)
    let left = 2
    control.fail = () => left-- > 0 ? Object.assign(new Error('locked'), { code: 'EPERM' }) : undefined
    expect(await store.removeProvider('claude')).toBe(10)
    expect(sizes(store)).toEqual([30, 30, 30, 30])
  })
})
