import { describe, expect, it } from 'vitest';

import { schema } from '@ogm/db';

import { allowanceRemaining } from '../src/budget/allowance.js';
import { recordUsage, releaseReservation, reserve } from '../src/budget/ledger.js';
import { makeDeps } from './helpers.js';

const NOW = new Date('2026-11-01T16:00:00.000Z');

function seed(dailyMicroUsd = 5_000_000) {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: NOW.toISOString(),
    })
    .run();
  deps.db.insert(schema.allowances).values({ userId: 'u_1', dailyMicroUsd }).run();
  deps.db
    .insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'feature',
      complexity: 2,
      state: 'running',
      start: 'now',
      slot: 'edit',
      plan: '{}',
      reservation: JSON.stringify({ amountMicroUsd: 3_000_000, sizeClass: 'medium', confidence: 'low' }),
      hardCapMicroUsd: 3_000_000,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    .run();
  return deps;
}

const defaults = { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' };

describe('allowance arithmetic', () => {
  it('subtracts only reservations from the current day in the reset zone', () => {
    const deps = seed();
    reserve({ db: deps.db, jobId: 'j_1', at: NOW, zone: defaults.resetZone });
    deps.db
      .insert(schema.budgetLedger)
      .values({
        id: 'l_yesterday',
        userId: 'u_1',
        jobId: 'j_1',
        kind: 'reservation',
        amountMicroUsd: 4_000_000,
        at: '2026-10-31T16:00:00.000Z',
        dayKey: '2026-10-31',
      })
      .run();

    expect(allowanceRemaining({ db: deps.db, userId: 'u_1', now: NOW, defaults })).toMatchObject({
      dailyMicroUsd: 5_000_000,
      remainingMicroUsd: 2_000_000,
    });
  });

  it('charges reconciled usage only beyond the reservation', () => {
    const deps = seed();
    reserve({ db: deps.db, jobId: 'j_1', at: NOW, zone: defaults.resetZone });
    recordUsage({
      db: deps.db,
      jobId: 'j_1',
      microUsd: 3_500_000,
      runId: 'run-1',
      at: NOW,
      zone: defaults.resetZone,
      note: 'test',
    });

    expect(allowanceRemaining({ db: deps.db, userId: 'u_1', now: NOW, defaults })).toMatchObject({
      remainingMicroUsd: 1_500_000,
    });
  });

  it('records usage deltas and releases unused reservation once', () => {
    const deps = seed();
    reserve({ db: deps.db, jobId: 'j_1', at: NOW, zone: defaults.resetZone });
    recordUsage({
      db: deps.db,
      jobId: 'j_1',
      microUsd: 1_000_000,
      runId: 'run-1',
      at: NOW,
      zone: defaults.resetZone,
      note: 'test',
    });
    recordUsage({
      db: deps.db,
      jobId: 'j_1',
      microUsd: 1_500_000,
      runId: 'run-1',
      at: NOW,
      zone: defaults.resetZone,
      note: 'test',
    });
    recordUsage({
      db: deps.db,
      jobId: 'j_1',
      microUsd: 1_500_000,
      runId: 'run-1',
      at: NOW,
      zone: defaults.resetZone,
      note: 'test',
    });

    expect(
      deps.db
        .select()
        .from(schema.budgetLedger)
        .all()
        .filter((row) => row.kind === 'usage')
        .map((row) => row.amountMicroUsd),
    ).toEqual([1_000_000, 500_000]);
    expect(releaseReservation({ db: deps.db, jobId: 'j_1', at: NOW, zone: defaults.resetZone })).toBe(1_500_000);
    expect(releaseReservation({ db: deps.db, jobId: 'j_1', at: NOW, zone: defaults.resetZone })).toBe(0);
  });

  it('rolls back a usage delta when the job total cannot be updated', () => {
    const deps = seed();
    deps.sqlite.exec(
      `CREATE TRIGGER fail_usage_total BEFORE UPDATE OF usage_micro_usd ON jobs
       BEGIN SELECT RAISE(ABORT, 'forced usage total failure'); END`,
    );

    expect(() =>
      recordUsage({
        db: deps.db,
        jobId: 'j_1',
        microUsd: 1_000_000,
        runId: 'run-1',
        at: NOW,
        zone: defaults.resetZone,
      }),
    ).toThrow(/forced usage total failure/);
    expect(deps.db.select().from(schema.budgetLedger).all()).toEqual([]);
    expect(deps.db.select().from(schema.jobs).get()?.usageMicroUsd).toBe(0);
  });
});
