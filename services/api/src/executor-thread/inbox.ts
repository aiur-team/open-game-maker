import { appendFileSync } from 'node:fs';

import type { AppDeps } from '../app/types.js';

/**
 * Adds one line to the Executor's inbox, `<UTC> <kind> <id> <rest>`, the format its watcher reads. False without an
 * inbox, or when it can't be written. The line is there on return, so a database transaction can wait for it.
 */
export function addInboxLine({ config, log }: Pick<AppDeps, 'config' | 'log'>, line: string): boolean {
  if (!config.executorInbox) return false;
  try {
    appendFileSync(config.executorInbox, `${new Date().toISOString().slice(0, 16)}Z ${line}\n`);
    return true;
  } catch (error) {
    log({ event: 'executor_inbox_failed', error: (error as NodeJS.ErrnoException).code });
    return false;
  }
}
