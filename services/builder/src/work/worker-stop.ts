import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { WorkRef } from '@ogm/contracts';

import { nodeRunner, type Runner } from '../fleet/systemctl.js';
import { ticketFolders } from './run-log.js';

// systemctl's exit code for a unit that is not loaded: that worker has already ended.
const NOT_LOADED = 5;

/**
 * Stops the worker the host's launcher started for a ticket. The launcher records the systemd user unit of the
 * ticket's latest run in `<dir>/<kind>-<issue>/unit`. systemd ends the unit in the background and kills whatever is
 * left after its stop timeout, so this returns before the worker is gone.
 *
 * Answers whether a worker was there to stop. It never throws: the ticket is already cancelled by then, and the fleet tick stops a worker this could not.
 */
export function createWorkerStop(
  dir: string,
  log: (entry: Record<string, unknown>) => void,
  run: Runner = nodeRunner,
): (ref: WorkRef) => Promise<boolean> {
  return async (ref) => {
    let stopped = false;
    for (const { folder } of await ticketFolders(dir, ref)) {
      const unit = (await readFile(join(folder, 'unit'), 'utf8').catch(() => '')).trim();
      // Only ever stop a unit the launcher named for this ticket.
      if (!new RegExp(`^codex-[a-z0-9]+-${ref.issue}-\\d{8}T\\d{6}Z$`, 'u').test(unit)) continue;
      const { code, stderr } = await run('systemctl', ['--user', 'stop', '--no-block', unit]);
      stopped ||= code === 0;
      if (code !== 0 && code !== NOT_LOADED)
        log({ event: 'admin-alert', code: 'worker_stop_failed', unit, exit: code, error: stderr.trim() });
    }
    return stopped;
  };
}
