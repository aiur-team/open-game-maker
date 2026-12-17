import type { CreateJobRequest } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { SLOT_STATES } from '../jobs/state.js';

/** Called inside job admission's transaction so competing editors cannot start two integrations. */
export function guardExternalIntegration(db: Db, request: CreateJobRequest): void {
  const prefix = 'edit:external-update:';
  if (!request.idempotencyKey?.startsWith(prefix)) return;
  const expected = `${prefix}${request.gameId}:`;
  if (
    request.kind !== 'feature' ||
    !request.idempotencyKey.startsWith(expected) ||
    !/^[a-f0-9]{40}:[a-f0-9]{40}:[1-9]\d*(?::retry)?$/u.test(request.idempotencyKey.slice(expected.length))
  )
    throw new HttpError(400, 'invalid_external_integration');
  const active = db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.gameId, request.gameId),
        inArray(schema.jobs.state, ['queued', ...SLOT_STATES]),
        sql`substr(${schema.jobs.idempotencyKey}, 1, ${prefix.length}) = ${prefix}`,
      ),
    )
    .get();
  if (active) throw new HttpError(409, 'external_integration_in_progress');
  const [current, upstream, , retry] = request.idempotencyKey.slice(expected.length).split(':');
  const pair = `${expected}${current}:${upstream}:`;
  const completed = db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.gameId, request.gameId),
        eq(schema.jobs.state, 'done'),
        sql`substr(${schema.jobs.idempotencyKey}, 1, ${pair.length}) = ${pair}`,
      ),
    )
    .get();
  if (completed && retry !== 'retry') throw new HttpError(409, 'external_integration_unverified');
}

/** Check in the message transaction so a terminal integration cannot accept a lost follow-up. */
export function guardExternalChat(db: Db, jobId: string): void {
  const job = db
    .select({ state: schema.jobs.state, key: schema.jobs.idempotencyKey })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, jobId))
    .get();
  if (job?.key?.startsWith('edit:external-update:') && ['done', 'failed', 'cancelled'].includes(job.state))
    throw new HttpError(409, 'external_integration_finished');
}
