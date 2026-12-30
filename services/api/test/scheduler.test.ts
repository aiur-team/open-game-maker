import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { resumeTarget, stopTarget } from '../src/costs/controls.js';
import { tick } from '../src/jobs/scheduler.js';
import { makeDeps } from './helpers.js';

const BEFORE = new Date('2026-11-02T07:59:59.000Z');
const RESET = new Date('2026-11-02T08:00:00.000Z');
const defaults = { dailyAllowanceMicroUsd: 20_000_000, resetZone: 'America/Los_Angeles' };

function setup() {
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

function queued(deps: ReturnType<typeof makeDeps>, id: string, createdAt: string, start: 'now' | 'at_reset' = 'now') {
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

describe('job scheduler', () => {
  it('keeps the creator slot for a cancelled job with an outstanding ticket', () => {
    const { deps } = setup();
    queued(deps, 'j_cancelled', '2026-11-01T00:00:00.000Z');
    deps.db
      .update(schema.jobs)
      .set({ state: 'cancelled', releasedAt: RESET.toISOString() })
      .where(eq(schema.jobs.id, 'j_cancelled'))
      .run();
    deps.db
      .insert(schema.jobTickets)
      .values({ jobId: 'j_cancelled', key: 'T1', issueNumber: 42, repo: 'owner/game', sig: 'ticket' })
      .run();
    queued(deps, 'j_waiting', '2026-11-01T01:00:00.000Z');
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual([]);
    deps.db
      .update(schema.jobTickets)
      .set({ terminalState: 'cancelled' })
      .where(eq(schema.jobTickets.jobId, 'j_cancelled'))
      .run();
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual(['j_waiting']);
  });
  it('retains the creator limit while a released job still has a nonterminal ticket', () => {
    const { deps } = setup();
    queued(deps, 'j_running', '2026-11-01T00:00:00.000Z');
    deps.db
      .update(schema.jobs)
      .set({ state: 'paused_budget', releasedAt: RESET.toISOString() })
      .where(eq(schema.jobs.id, 'j_running'))
      .run();
    deps.db
      .insert(schema.jobTickets)
      .values({ jobId: 'j_running', key: 'T1', issueNumber: 42, repo: 'owner/game', sig: 'ticket' })
      .run();
    queued(deps, 'j_waiting', '2026-11-01T01:00:00.000Z');

    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual([]);
    deps.db
      .update(schema.jobTickets)
      .set({ terminalState: 'done' })
      .where(eq(schema.jobTickets.jobId, 'j_running'))
      .run();
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual(['j_waiting']);
  });
  it('honors a creator limit above one', () => {
    const { deps } = setup();
    queued(deps, 'j_first', '2026-11-01T00:00:00.000Z');
    queued(deps, 'j_second', '2026-11-01T01:00:00.000Z');
    expect(
      tick(
        { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults: { ...defaults, creatorJobLimit: 2 } },
        RESET,
      ),
    ).toEqual(['j_first', 'j_second']);
  });
  it('allows the creator limit to be disabled', () => {
    const { deps } = setup();
    queued(deps, 'j_first', '2026-11-01T00:00:00.000Z');
    queued(deps, 'j_second', '2026-11-01T01:00:00.000Z');
    expect(
      tick(
        { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults: { ...defaults, creatorJobLimit: 0 } },
        RESET,
      ),
    ).toEqual(['j_first', 'j_second']);
  });
  it('starts at most one job per creator while allowing another creator to start', () => {
    const { deps } = setup();
    deps.db
      .insert(schema.budgetSettings)
      .values({
        id: 'instance',
        resetZone: defaults.resetZone,
        unitLabel: 'energy',
        microUsdPerUnit: 100_000,
        platformCapMicroUsd: 50_000_000,
        slotsNewGame: 3,
        slotsEdit: 3,
        hardCapMultiplier: 1,
      })
      .run();
    queued(deps, 'j_first', '2026-11-01T00:00:00.000Z');
    queued(deps, 'j_second', '2026-11-01T01:00:00.000Z');
    queued(deps, 'j_other', '2026-11-01T02:00:00.000Z');
    deps.db.update(schema.jobs).set({ creatorId: 'u_2' }).where(eq(schema.jobs.id, 'j_other')).run();

    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual([
      'j_first',
      'j_other',
    ]);
    deps.db.update(schema.jobs).set({ state: 'done' }).where(eq(schema.jobs.id, 'j_first')).run();
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual(['j_second']);
  });

  it('starts a staged child while the planner is still running', () => {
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
    const input = { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults };
    expect(tick(input, RESET)).toEqual([]);
    deps.db
      .update(schema.jobs)
      .set({ aiurIssueNumber: 42, aiurRepo: 'owner/game' })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    expect(tick(input, RESET)).toEqual([]);
    deps.db
      .update(schema.jobs)
      .set({ plan: JSON.stringify({ _plannerBase: { branch: 'aiur/42', sha: 'a'.repeat(40) } }) })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    expect(tick(input, RESET)).toEqual(['j_child']);
    expect(deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_child')).get()?.state).toBe('admitted');
  });

  it('keeps a waiting child out of dispatch if the planner fails', () => {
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
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual([]);
    const child = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_child')).get()!;
    expect(child.state).toBe('queued');
    expect(child.releasedAt).toBeNull();
  });

  it('starts an at-reset job exactly when the budget reset arrives', () => {
    const { deps, started, changed } = setup();
    queued(deps, 'j_reset', BEFORE.toISOString(), 'at_reset');

    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, BEFORE)).toEqual([]);
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual(['j_reset']);
    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual([]);
    expect(deps.db.select().from(schema.jobs).get()?.state).toBe('admitted');
    expect(started).toEqual(['j_reset']);
    expect(changed).toEqual(['j_reset']);
  });

  it('takes the oldest queued edit when only one slot is free', () => {
    const { deps, started } = setup();
    deps.db
      .insert(schema.budgetSettings)
      .values({
        id: 'instance',
        resetZone: defaults.resetZone,
        unitLabel: 'energy',
        microUsdPerUnit: 100_000,
        platformCapMicroUsd: 50_000_000,
        slotsNewGame: 1,
        slotsEdit: 1,
        hardCapMultiplier: 1,
      })
      .run();
    queued(deps, 'j_old', '2026-11-01T00:00:00.000Z');
    queued(deps, 'j_new', '2026-11-01T01:00:00.000Z');

    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual(['j_old']);
    expect(started).toEqual(['j_old']);
    expect(
      deps.db
        .select()
        .from(schema.jobs)
        .all()
        .map(({ id, state }) => [id, state]),
    ).toEqual([
      ['j_old', 'admitted'],
      ['j_new', 'queued'],
    ]);
  });

  it('promotes queued work after an active job releases its slot', () => {
    const { deps } = setup();
    deps.db
      .insert(schema.budgetSettings)
      .values({
        id: 'instance',
        resetZone: defaults.resetZone,
        unitLabel: 'energy',
        microUsdPerUnit: 100_000,
        platformCapMicroUsd: 50_000_000,
        slotsNewGame: 1,
        slotsEdit: 1,
        hardCapMultiplier: 1,
      })
      .run();
    queued(deps, 'j_released', '2026-11-01T00:00:00.000Z');
    deps.db
      .update(schema.jobs)
      .set({ state: 'running', releasedAt: RESET.toISOString() })
      .where(eq(schema.jobs.id, 'j_released'))
      .run();
    queued(deps, 'j_waiting', '2026-11-01T01:00:00.000Z');

    expect(tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults }, RESET)).toEqual(['j_waiting']);
  });
});

it('admits no job while an admin has stopped the agents, and takes them in order afterwards (#3721)', () => {
  const { deps, started } = setup();
  queued(deps, 'j_1', BEFORE.toISOString());
  const run = () => tick({ db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults, now: () => RESET });
  stopTarget(deps.db, 'agents', { userId: 'u-admin' }, BEFORE);
  expect(run()).toEqual([]);
  expect(deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, 'j_1')).get()?.state).toBe('queued');
  resumeTarget(deps.db, 'agents', { resetsAt: RESET.toISOString() }, { userId: 'u-admin' }, BEFORE);
  run();
  expect(started).toEqual(['j_1']);
});
