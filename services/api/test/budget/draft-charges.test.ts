import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { allowanceRemaining, platformDayTotal } from '../../src/budget/allowance.js';
import { energySource } from '../../src/energy/source.js';
import { makeDeps } from '../helpers.js';

describe('draft spend reservations', () => {
  it('charges concurrent and cross-reset drafts until the day after confirmed stop', () => {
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
    expect(remaining('2026-11-02T12:00:00Z')).toBe(2_000_000);
    expect(platformDayTotal(deps.db, new Date('2026-11-02T12:00:00Z'), defaults)).toBe(3_500_000);
    expect(energySource({ db: deps.db, zone: 'UTC' }).snapshot(new Date('2026-11-02T12:00:00Z')).usage).toMatchObject({
      day: 3_500_000,
      week: 3_500_000,
      month: 3_500_000,
    });
    expect(remaining('2026-11-03T12:00:00Z')).toBe(3_000_000);
    expect(
      allowanceRemaining({
        db: deps.db,
        userId: 'u',
        now: new Date('2026-11-03T12:00:00Z'),
        defaults,
      }).remainingMicroUsd,
    ).toBe(3_000_000);
  });
});
