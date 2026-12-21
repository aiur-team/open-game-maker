import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { creatorHoldsSlot } from '../../src/jobs/creator-slot.js';
import { tick } from '../../src/jobs/scheduler.js';
import { plannerChildStatus } from '../../src/previews/planner-child.js';
import { makeDeps } from '../helpers.js';

const at = '2026-12-21T00:00:00.000Z';
const defaults = { dailyAllowanceMicroUsd: 20_000_000, resetZone: 'America/Los_Angeles' };

it('never admits a filed QA planner child, even when its parent releases the creator slot', () => {
  const deps = makeDeps();
  const game = {
    id: 'g_test',
    ownerId: 'u_1',
    title: 'QA game',
    visibility: 'private' as const,
    repoVisibility: 'private' as const,
    createdAt: at,
  };
  deps.db
    .insert(schema.games)
    .values([
      { ...game, test: true },
      { ...game, id: 'g_real' },
    ])
    .run();
  const job = {
    id: 'j_parent',
    gameId: game.id,
    branchId: 'main',
    creatorId: 'u_1',
    kind: 'new_game' as const,
    state: 'done' as const,
    complexity: 1,
    start: 'now' as const,
    slot: 'new_game' as const,
    plan: '{}',
    reservation: '{"amountMicroUsd":500000,"sizeClass":"small","confidence":"low"}',
    hardCapMicroUsd: 500_000,
    createdAt: at,
    updatedAt: at,
    releasedAt: at,
  };
  deps.db
    .insert(schema.jobs)
    .values([
      job,
      {
        ...job,
        id: 'j_child',
        kind: 'feature',
        slot: 'edit',
        state: 'queued',
        releasedAt: null,
        aiurIssueNumber: 44,
        idempotencyKey: 'planner:j_parent:starter',
        plan: JSON.stringify({ _plannerBase: { branch: 'aiur/42', sha: 'a'.repeat(40) } }),
      },
      { ...job, id: 'j_real', gameId: 'g_real', kind: 'feature', slot: 'edit', state: 'queued', releasedAt: null },
    ])
    .run();
  deps.db
    .insert(schema.jobTickets)
    .values({ jobId: 'j_child', key: 'build', issueNumber: 44, repo: 'owner/games', sig: 'test', filedAt: at })
    .run();
  const started: string[] = [];
  deps.events.on('job.started', ({ jobId }) => started.push(jobId));

  expect(plannerChildStatus(deps, 'j_parent', 'starter')).toMatchObject({ issueNumber: 44, todoAt: null, filedAt: at });
  expect(creatorHoldsSlot(deps.db, 'u_1', 1)).toBe(false);
  const scheduler = { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults };
  expect(tick(scheduler, new Date(at))).toEqual(['j_real']);
  expect(tick(scheduler, new Date(at))).toEqual([]);
  expect(started).toEqual(['j_real']);
  expect(deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_child')).get()?.state).toBe('queued');
  deps.sqlite.close();
});
