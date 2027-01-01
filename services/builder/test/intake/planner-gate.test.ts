import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { NOW, PLAN, close, harness } from './parent-fixtures.js';

// #5137: a New Game's part whose gate never lifts reaches the maker as a failed build, not only a log line.
it('fails an admitted child whose planner gate will not lift for 15 minutes, with a reason (#5137)', async () => {
  const input = harness('feature');
  const job = input.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()!;
  input.db
    .insert(schema.jobs)
    .values({ ...job, id: 'j_parent', kind: 'new_game', idempotencyKey: null })
    .run();
  input.db
    .insert(schema.jobTickets)
    .values({ jobId: 'j_parent', key: 'new-game', issueNumber: 42, repo: 'owner/game', sig: 'parent' })
    .run();
  input.db
    .update(schema.jobs)
    .set({
      state: 'queued',
      idempotencyKey: 'planner:j_parent:starter',
      plan: JSON.stringify({ ...PLAN, tickets: [{ ...PLAN.tickets[0], skills: ['gm-core', 'role:gameplay'] }] }),
    })
    .where(eq(schema.jobs.id, 'j_1'))
    .run();
  await input.intake.fileJob('j_1');
  vi.mocked(input.issues.labels).mockResolvedValue(['lantern-bay:todo']);
  vi.mocked(input.issues.unblockBy!).mockRejectedValue(new Error('planner gate still present'));
  const admitted = (at: number) =>
    input.db
      .update(schema.jobs)
      .set({ state: 'admitted', updatedAt: new Date(NOW.getTime() - at * 60_000).toISOString() })
      .where(eq(schema.jobs.id, 'j_1'))
      .run();
  admitted(1);
  await expect(input.intake.fileJob('j_1')).resolves.toEqual({ deferred: 'github' });
  admitted(16);
  await expect(input.intake.fileJob('j_1')).resolves.toMatchObject({ failed: 'github' });
  expect(input.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()).toMatchObject({
    state: 'failed',
    failureReasons: '["planner_gate_failed"]',
  });
  close(input);
});
