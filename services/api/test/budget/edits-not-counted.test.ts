import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { admit } from '../../src/jobs/admission.js';
import { ids, insertJob, NOW, plan, worked, ZONE } from './fixture.js';

// The creator, 2026-12-23: "minerals and gas are the only thing that should limit editing" (#4034). A limit saved before
// that, and any number of edits this week, refuse nothing.
it.each(['feature', 'repair'] as const)('never refuses %s for a weekly count', async (kind) => {
  const deps = worked();
  const date = new Date();
  const email = 'tester@example.test';
  deps.db
    .insert(schema.user)
    .values({ id: ids.creator, name: 'Tester', email, emailVerified: true, createdAt: date, updatedAt: date })
    .run();
  deps.db
    .insert(schema.allowedUsers)
    .values({ email, role: 'maker', addedBy: 'env', addedAt: date.toISOString() })
    .run();
  deps.db.insert(schema.weeklyJobBudgets).values({ email, newGames: 0, edits: 0 }).run();
  for (let index = 0; index < 25; index += 1) insertJob(deps, { id: `edit-${index}`, state: 'done' });
  const actor = { userId: ids.creator, platformRole: 'none', capability: 'creator' } as const;
  await expect(
    admit(
      {
        db: deps.db,
        sqlite: deps.sqlite,
        events: deps.events,
        defaults: { dailyAllowanceMicroUsd: 20_000_000, resetZone: ZONE },
        now: () => NOW,
      },
      { gameId: ids.game, branchId: 'main', kind, complexity: 1, plan, start: 'now' },
      actor,
    ),
  ).resolves.toMatchObject({ jobId: expect.any(String) });
});
