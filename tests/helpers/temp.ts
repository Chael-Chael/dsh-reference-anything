import { rm } from 'node:fs/promises'

/**
 * Remove a test's temp directory. Windows deletes a file only once its last
 * handle closes, and an antivirus scan can hold one briefly, so the parent's
 * rmdir may see ENOTEMPTY or EPERM. A handle leaked by our own code outlives
 * the retries and still fails the test.
 */
export const removeTemp = (path: string): Promise<void> => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
