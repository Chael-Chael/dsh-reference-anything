import { scanConversations } from './scanners.mjs'

// Probe results per transcript file, reused while the file's fingerprint
// (size and mtime) is unchanged. A rescan then only re-reads changed files,
// which matters for large compressed Codex rollouts.
//
// The Host keeps them across restarts: the first request for a scan root may
// carry `seed` (the rows saved last time), and a reply carries `probes` (this
// root's rows: every file the scan looked at) whenever they changed since the
// last reply or seed for that root. Files the scan no longer sees are simply
// absent from `probes`, so the saved set never outgrows the disk.
const PROBE_LIMIT = 20000
const probes = new Map()
const probeKey = (format, path) => format + '\0' + path
const probeCache = {
  async get(format, path, fingerprint) {
    const hit = probes.get(probeKey(format, path))
    return hit !== undefined && hit.fingerprint === JSON.stringify(fingerprint) ? hit.entries : undefined
  },
  async remember(format, path, fingerprint, entries) {
    const key = probeKey(format, path)
    probes.delete(key)
    if (probes.size >= PROBE_LIMIT) probes.delete(probes.keys().next().value)
    probes.set(key, { fingerprint: JSON.stringify(fingerprint), entries })
  },
}

/** The probe cache as one scan sees it, recording every file it looked at. */
function tracked(touched) {
  return {
    async get(format, path, fingerprint) {
      const entries = await probeCache.get(format, path, fingerprint)
      if (entries !== undefined) touched.set(path, { fingerprint: JSON.stringify(fingerprint), entries })
      return entries
    },
    async remember(format, path, fingerprint, entries) {
      await probeCache.remember(format, path, fingerprint, entries)
      touched.set(path, { fingerprint: JSON.stringify(fingerprint), entries })
    },
  }
}

// Last rows sent or seeded per scan root, so an unchanged rescan sends nothing.
const reported = new Map()

// One scan per format at a time: overlapping roots of one agent (a custom
// directory inside a default one) then reuse each other's probes instead of
// reading the same files twice. Different formats still scan in parallel.
const queues = new Map()
process.on('message', ({ id, key, input, seed }) => {
  const format = String(input?.format)
  if (Array.isArray(seed)) {
    for (const [path, fingerprint, entries] of seed) {
      if (!probes.has(probeKey(format, path))) probes.set(probeKey(format, path), { fingerprint, entries })
    }
    if (key !== undefined) reported.set(key, JSON.stringify(seed))
  }
  const next = (queues.get(format) ?? Promise.resolve()).then(async () => {
    try {
      const touched = new Map()
      const result = await scanConversations(input, tracked(touched))
      const rows = [...touched].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, hit]) => [path, hit.fingerprint, hit.entries])
      const text = JSON.stringify(rows)
      const changed = key !== undefined && reported.get(key) !== text
      if (changed) reported.set(key, text)
      process.send?.({ id, result, ...(changed ? { probes: rows } : {}) })
    } catch (error) { process.send?.({ id, error: error.message || String(error) }) }
  })
  queues.set(format, next)
  next.then(() => { if (queues.get(format) === next) queues.delete(format) })
})
process.on('disconnect', () => process.exit())
