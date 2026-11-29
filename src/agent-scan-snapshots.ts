/**
 * The last transcript scan per scan request, kept across restarts.
 *
 * A cold scan of a large Codex corpus takes tens of seconds (every compressed
 * rollout is decompressed to read its head and tail). With this table the
 * first `@` after a restart answers from the previous run's metadata while a
 * fresh scan runs behind it (see `AgentScanCache.seed`). Metadata only, the
 * same fields the menu shows: readers always open the original file, and
 * every read still re-checks the source switch and allowed directories.
 *
 * A domain of its own, so adding it never touches the version of the
 * bookmark domain (storage domains have no migrations).
 */
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { discoverySchema } from './chat-import-discovery.ts'

const snapshotRecordSchema = z.object({ savedAt: z.number(), snapshot: discoverySchema })

export const agentScanSnapshotDomainSpec = defineDomain({
  name: 'reference_local_agent_scans',
  version: 1,
  tables: {
    snapshots: domainTable<string, z.infer<typeof snapshotRecordSchema>>(snapshotRecordSchema),
  },
})

/**
 * Per-file probe results of each scan root: `[path, fingerprint, entries]`,
 * where the fingerprint is the file's size and mtime. With them a rescan after
 * a restart re-reads only files that changed, instead of decompressing every
 * Codex rollout again (about 1400 files, 9-23 s, on a real profile; the rows
 * take about 0.5 MB). Rows hold the same metadata as {@link agentScanSnapshotDomainSpec}.
 * A domain of its own for the same reason: no migrations.
 */
const probeRowSchema = z.tuple([z.string(), z.string(), z.unknown()])
const probeRecordSchema = z.object({ savedAt: z.number(), rows: z.array(probeRowSchema) })

export const agentScanProbeDomainSpec = defineDomain({
  name: 'reference_local_agent_probes',
  version: 1,
  tables: {
    probes: domainTable<string, z.infer<typeof probeRecordSchema>>(probeRecordSchema),
  },
})

export type ScanSnapshot = z.infer<typeof discoverySchema>
export type ScanProbeRow = z.infer<typeof probeRowSchema>

/** What the scanner needs from persistence. */
export interface ScanSnapshotStore {
  load(key: string): ScanSnapshot | undefined
  save(key: string, snapshot: ScanSnapshot): Promise<void>
  /** Probe rows of one scan root, seeded into a fresh scan worker. */
  loadProbes?(key: string): readonly ScanProbeRow[] | undefined
  saveProbes?(key: string, rows: readonly ScanProbeRow[]): Promise<void>
}

export function domainScanSnapshots(
  domain: Domain<typeof agentScanSnapshotDomainSpec>,
  probes?: Domain<typeof agentScanProbeDomainSpec>,
): ScanSnapshotStore {
  const table = domain.table('snapshots')
  const probeTable = probes?.table('probes')
  return {
    load: key => table.get(key)?.snapshot,
    save: async (key, snapshot) => { await table.put(key, { savedAt: Date.now(), snapshot }) },
    ...(probeTable ? {
      loadProbes: (key: string) => probeTable.get(key)?.rows,
      saveProbes: async (key: string, rows: readonly ScanProbeRow[]) => { await probeTable.put(key, { savedAt: Date.now(), rows: [...rows] }) },
    } : {}),
  }
}
