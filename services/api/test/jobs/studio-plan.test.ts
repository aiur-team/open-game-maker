import { MAX_PLAN_STEPS, MAX_STUDIO_STEPS, type CreateJobRequest } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { admit } from '../../src/jobs/admission.js';
import { makeDeps } from '../helpers.js';

const actor = { userId: 'u_1', platformRole: 'none' as const, capability: 'creator' as const };
const defaults = { dailyAllowanceMicroUsd: 1_000_000_000, resetZone: 'America/Los_Angeles' };

function harness() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: '2026-11-01T16:00:00.000Z',
    })
    .run();
  const ask = (plan: CreateJobRequest['plan'], kind: CreateJobRequest['kind'] = 'feature') =>
    admit({ ...deps, defaults }, { gameId: 'g_1', branchId: 'main', kind, complexity: 3, plan, start: 'now' }, actor);
  return { deps, ask };
}

// #4851: a new game's plan may be long, but the studio queues every step of an edit at once.
describe('a long plan and the studio queue', () => {
  const steps = (count: number, dependsOn: string[] = []) => ({
    title: 'Goblin camp',
    summary: 'Add the camp',
    scope: { included: ['camp'], excluded: [] },
    tickets: Array.from({ length: count }, (_, index) => ({
      key: `T${index}`,
      skills: [],
      dependsOn,
      acceptanceCriteria: ['loads'],
    })),
  });
  const refused = (plan: CreateJobRequest['plan']) =>
    harness()
      .ask(plan)
      .then(
        () => 'taken',
        (error: Error) => error.message,
      );

  it('queues no more steps of one request than before', async () => {
    expect(await refused(steps(MAX_STUDIO_STEPS))).toBe('taken');
    expect(await refused(steps(MAX_STUDIO_STEPS + 1))).toContain(`at most ${MAX_STUDIO_STEPS} steps`);
    expect(MAX_STUDIO_STEPS).toBe(12);
  });

  it('starts no step that waits for a ticket its queue cannot see', async () => {
    expect(await refused(steps(1, ['#12']))).toContain('"T0" waits for a ticket outside');
  });

  it('runs as many jobs at once for a long new game as for a short one', async () => {
    const states = async (count: number) => {
      const { deps, ask } = harness();
      for (let started = 0; started < 2; started += 1) await ask(steps(count), 'new_game');
      return deps.db
        .select()
        .from(schema.jobs)
        .all()
        .map(({ state }) => state);
    };
    expect(await states(1)).toEqual(['admitted', 'queued']);
    expect(await states(MAX_PLAN_STEPS)).toEqual(await states(1));
  });
});
