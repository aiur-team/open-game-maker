import { schema } from '@ogm/db';

import { makeDeps } from './helpers.js';

export const BEFORE = new Date('2026-11-02T07:59:59.000Z');
export const RESET = new Date('2026-11-02T08:00:00.000Z');
export const defaults = { dailyAllowanceMicroUsd: 20_000_000, resetZone: 'America/Los_Angeles' };

export function setup() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: BEFORE.toISOString(),
    })
    .run();
  const started: string[] = [];
  const changed: string[] = [];
  deps.events.on('job.started', ({ jobId }) => started.push(jobId));
  deps.events.on('job.changed', ({ jobId }) => changed.push(jobId));
  return { deps, started, changed };
}

export function queued(
  deps: ReturnType<typeof makeDeps>,
  id: string,
  createdAt: string,
  start: 'now' | 'at_reset' = 'now',
) {
  deps.db
    .insert(schema.jobs)
    .values({
      id,
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'feature',
      complexity: 1,
      state: 'queued',
      start,
      startAt: start === 'at_reset' ? RESET.toISOString() : null,
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Feature',
        summary: 'Build it',
        scope: { included: ['feature'], excluded: [] },
        tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['works'] }],
      }),
      reservation: '{"amountMicroUsd":500000,"sizeClass":"small","confidence":"low"}',
      hardCapMicroUsd: 500_000,
      createdAt,
      updatedAt: createdAt,
    })
    .run();
}
