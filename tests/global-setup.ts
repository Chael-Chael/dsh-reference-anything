import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Give every run an empty home and its own temp directory. Tests must neither
 * read nor write the developer's real `~/.dsh`, and what they leave in the temp
 * directory goes away with the run. Workers inherit this environment.
 */
export default function setup(): () => void {
  // The opt-in corpus test reads the developer's own transcripts on purpose.
  if (process.env.DSH_AGENT_CORPUS === '1') return () => {}
  const root = mkdtempSync(join(tmpdir(), 'reference-anything-tests-'))
  const home = join(root, 'home')
  const temp = join(root, 'tmp')
  mkdirSync(home)
  mkdirSync(temp)
  Object.assign(process.env, { HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp })
  if (homedir() !== home || tmpdir() !== temp) throw new Error('Tests could not be isolated from the real home directory')
  return () => {
    // Best effort: a scanner or antivirus may still hold a file for a moment.
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* the OS cleans its temp directory */ }
  }
}
