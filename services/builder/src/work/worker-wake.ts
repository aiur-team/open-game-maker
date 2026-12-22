import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Asks the host to look for app work now instead of at its next ten-minute tick (#3313): `ogm-app-wake.path` watches for
 * this file in the launcher's state folder. It never throws: the ticket is already queued by then, and the tick still
 * finds it.
 */
export function createWorkerWake(dir: string, log: (entry: Record<string, unknown>) => void): () => Promise<void> {
  return () =>
    writeFile(join(dir, 'app-wake'), '').catch((error: unknown) =>
      log({ event: 'admin-alert', code: 'worker_wake_failed', error: String(error) }),
    );
}
