import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { tick } from '../src/jobs/scheduler.js';
import { BEFORE, RESET, defaults, queued, setup } from './scheduler-fixtures.js';

// #5137: a planner child that can never start ends, with a reason, instead of waiting in the queue forever.
describe('stranded planner children', () => {
  it('cancels a waiting child with a log line if the planner fails (#5137)', () => {
    const { deps } = setup();
    queued(deps, 'j_parent', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({ kind: 'new_game', slot: 'new_game', state: 'failed' })
      .where(eq(schema.jobs.id, 'j_parent'))
      .run();
    queued(deps, 'j_child', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({ idempotencyKey: 'planner:j_parent:starter' })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    const log = vi.fn();
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults, log }, RESET)).toEqual([]);
    const child = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_child')).get()!;
    expect(child.state).toBe('cancelled');
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'planner_child_stranded', jobId: 'j_child', reason: 'planner_stopped' }),
    );
  });

  it('fails a child the finished planner left without a base, with its reason (#5137)', () => {
    const { deps } = setup();
    queued(deps, 'j_parent', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({ kind: 'new_game', slot: 'new_game', state: 'done' })
      .where(eq(schema.jobs.id, 'j_parent'))
      .run();
    queued(deps, 'j_child', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({ idempotencyKey: 'planner:j_parent:starter' })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual([]);
    const child = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_child')).get()!;
    expect(child).toMatchObject({ state: 'failed', failureReasons: '["planner_base_missing"]' });
  });

  it('says why a child waits while its planner still works (#5137)', () => {
    const { deps } = setup();
    queued(deps, 'j_parent', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({ kind: 'new_game', slot: 'new_game', state: 'running' })
      .where(eq(schema.jobs.id, 'j_parent'))
      .run();
    queued(deps, 'j_child', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({ idempotencyKey: 'planner:j_parent:starter' })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual([]);
    const child = () => deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_child')).get()!;
    expect(child()).toMatchObject({ state: 'queued', failureReasons: '["waiting_plan"]' });
  });
});
