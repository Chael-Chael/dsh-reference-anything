import { rm } from 'node:fs/promises'

/**
 * Remove a test's temp directory. Windows removes a file only once its last
 * handle closes, so the parent's rmdir can briefly see ENOTEMPTY or EPERM in a
 * busy full run. A handle leaked by our own code outlives the retries and still
 * fails the test.
 */
export const removeTemp = (path: string): Promise<void> => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
