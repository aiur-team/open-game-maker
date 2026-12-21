import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { allowanceRemaining, platformDayTotal } from '../../src/budget/allowance.js';
import { energySource } from '../../src/energy/source.js';
import { makeDeps } from '../helpers.js';

describe('legacy draft spend reservations', () => {
  it('counts each historical draft cap once on its start day', () => {
    const deps = makeDeps();
    deps.db
      .insert(schema.draftBudget)
      .values([
        { draftId: 'active', userId: 'u', capMicroUsd: 2_000_000, startedAt: '2026-11-01T10:00:00Z' },
        {
          draftId: 'stopped',
          userId: 'u',
          capMicroUsd: 1_000_000,
          startedAt: '2026-11-01T10:00:00Z',
          settledAt: '2026-11-02T10:00:00Z',
        },
        { draftId: 'other', userId: 'v', capMicroUsd: 500_000, startedAt: '2026-11-02T10:00:00Z' },
      ])
      .run();
    const defaults = { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'UTC' };
    const remaining = (day: string) =>
      allowanceRemaining({ db: deps.db, userId: 'u', now: new Date(day), defaults }).remainingMicroUsd;
    expect(remaining('2026-11-01T12:00:00Z')).toBe(2_000_000);
    expect(remaining('2026-11-02T12:00:00Z')).toBe(5_000_000);
    expect(platformDayTotal(deps.db, new Date('2026-11-02T12:00:00Z'), defaults)).toBe(500_000);
    expect(energySource({ db: deps.db, zone: 'UTC' }).snapshot(new Date('2026-11-02T12:00:00Z')).usage).toMatchObject({
      day: 500_000,
      week: 500_000,
      month: 3_500_000,
    });
    expect(remaining('2026-11-03T12:00:00Z')).toBe(5_000_000);
  });

  it('keeps the cap of an older ticket-backed worker until it is confirmed stopped', () => {
    const { db } = makeDeps();
    const startedAt = '2026-11-01T10:00:00Z';
    const now = new Date('2026-11-02T12:00:00Z');
    const defaults = { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'UTC' };
    db.insert(schema.gameDrafts)
      .values({
        id: 'legacy-worker',
        creatorId: 'u',
        choices: '{}',
        status: 'open',
        ticketRepo: 'instance/games',
        ticketNumber: 42,
        createdAt: startedAt,
        updatedAt: startedAt,
        expiresAt: now.toISOString(),
      })
      .run();
    db.insert(schema.draftBudget)
      .values({ draftId: 'legacy-worker', userId: 'u', capMicroUsd: 1_500_000, startedAt })
      .run();

    expect(platformDayTotal(db, now, defaults)).toBe(1_500_000);
    db.update(schema.draftBudget)
      .set({ settledAt: now.toISOString() })
      .where(eq(schema.draftBudget.draftId, 'legacy-worker'))
      .run();
    expect(platformDayTotal(db, now, defaults)).toBe(0);
    expect(energySource({ db, zone: 'UTC' }).snapshot(now).usage).toMatchObject({ day: 0, week: 0, month: 1_500_000 });
  });
});

describe('measured draft spend windows', () => {
  it('sums measured turns by the allowance calendar across local midnight and retains settled spend', () => {
    const { db } = makeDeps();
    const defaults = { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' };
    db.insert(schema.budgetSettings)
      .values({
        id: 'instance',
        resetZone: defaults.resetZone,
        unitLabel: 'energy',
        microUsdPerUnit: 100_000,
        slotsNewGame: 1,
        slotsEdit: 3,
        hardCapMultiplier: 1,
      })
      .run();
    db.insert(schema.draftBudget)
      .values([
        {
          draftId: 'settled',
          userId: 'u',
          capMicroUsd: 1_500_000,
          startedAt: '2026-11-01T06:00:00Z',
          settledAt: '2026-11-02T09:00:00Z',
          legacyAccounting: false,
        },
        {
          draftId: 'idle',
          userId: 'u',
          capMicroUsd: 1_500_000,
          startedAt: '2026-11-01T06:00:00Z',
          legacyAccounting: false,
        },
        {
          draftId: 'other',
          userId: 'v',
          capMicroUsd: 1_500_000,
          startedAt: '2026-11-02T09:00:00Z',
          legacyAccounting: false,
        },
      ])
      .run();
    db.insert(schema.draftTurnCharges)
      .values([
        { id: 'october', draftId: 'settled', startedAt: '2026-11-01T06:59:00Z', costMicroUsd: 10_000 },
        { id: 'sunday', draftId: 'settled', startedAt: '2026-11-01T07:00:00Z', costMicroUsd: 20_000 },
        { id: 'monday', draftId: 'settled', startedAt: '2026-11-02T08:00:00Z', costMicroUsd: 40_000 },
        { id: 'other', draftId: 'other', startedAt: '2026-11-02T09:00:00Z', costMicroUsd: 100_000 },
      ])
      .run();

    const now = new Date('2026-11-02T12:00:00Z');
    expect(allowanceRemaining({ db, userId: 'u', now, defaults }).remainingMicroUsd).toBe(4_960_000);
    expect(platformDayTotal(db, now, defaults)).toBe(140_000);
    // Even when the instance display uses UTC, the ledger uses the configured allowance calendar.
    expect(energySource({ db, zone: 'UTC' }).snapshot(now).usage).toMatchObject({
      day: 140_000,
      week: 140_000,
      month: 160_000,
    });
    expect(platformDayTotal(db, new Date('2026-11-03T12:00:00Z'), defaults)).toBe(0);
  });
});
