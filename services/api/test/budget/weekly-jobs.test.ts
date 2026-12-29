import { describe, expect, it } from 'vitest';
import { schema } from '@ogm/db';

import { weeklyJobs } from '../../src/budget/weekly-jobs.js';
import { ids, insertJob, NOW, worked, ZONE } from './fixture.js';

describe('weekly job budget', () => {
  it('counts only the new games a creator started within the local week', () => {
    const deps = worked();
    insertJob(deps, { id: 'new-game', kind: 'new_game', slot: 'new_game' });
    insertJob(deps, { id: 'repair', kind: 'repair' });
    insertJob(deps, { id: 'scope', kind: 'scope' });
    insertJob(deps, { id: 'old', createdAt: '2026-10-25T12:00:00.000Z' });
    insertJob(deps, { id: 'other', creatorId: ids.other });
    expect(weeklyJobs(deps.db, ids.creator, NOW, ZONE)).toMatchObject({
      limits: { newGames: 2 },
      remaining: { newGames: 1 },
      resetsAt: '2026-11-02T08:00:00.000Z',
    });
    expect(weeklyJobs(deps.db, ids.creator, NOW, ZONE).remaining).not.toHaveProperty('edits');
  });

  it('reserves scheduled jobs in the week they will start', () => {
    const deps = worked();
    insertJob(deps, {
      id: 'scheduled',
      kind: 'new_game',
      slot: 'new_game',
      start: 'at_reset',
      startAt: '2026-11-02T08:00:00.000Z',
    });
    expect(weeklyJobs(deps.db, ids.creator, NOW, ZONE).remaining.newGames).toBe(2);
    expect(weeklyJobs(deps.db, ids.creator, new Date('2026-11-02T08:00:00.000Z'), ZONE).remaining.newGames).toBe(1);
  });

  it('uses explicit per-user limits, including unlimited', () => {
    const deps = worked();
    const date = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: ids.creator,
        name: 'Tester',
        email: 'tester@example.test',
        emailVerified: true,
        createdAt: date,
        updatedAt: date,
      })
      .run();
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: 'tester@example.test', role: 'maker', addedBy: 'env', addedAt: date.toISOString() })
      .run();
    deps.db.insert(schema.weeklyJobBudgets).values({ email: 'tester@example.test', newGames: null }).run();
    expect(weeklyJobs(deps.db, ids.creator, NOW, ZONE).remaining).toEqual({ newGames: null });
  });
});
