import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { markTerminal, type LifecycleDeps } from './spend-cap.js';

/** `markTerminal` for a job that may be gone by now, deleted with its game. */
export function markJobTerminal(deps: LifecycleDeps, jobId: string, terminal: 'done' | 'failed' | 'cancelled'): void {
  const job = deps.db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
  if (job) markTerminal(deps, jobId, terminal);
}
