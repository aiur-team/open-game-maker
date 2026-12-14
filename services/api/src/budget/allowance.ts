import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { dayKey, nextReset } from './reset.js';
import { dailyAllowance, getBudgetSettings, type BudgetDefaults } from './settings.js';
import { draftCharges } from './draft-charges.js';

type Charge = { reservation: number; release: number; usage: number; adjustment: number };

function charges(db: Db, key: string, userId?: string): number {
  const where = userId
    ? and(eq(schema.budgetLedger.userId, userId), eq(schema.budgetLedger.dayKey, key))
    : eq(schema.budgetLedger.dayKey, key);
  return netCharges(db.select().from(schema.budgetLedger).where(where).all());
}

// A job's charge is the greater of its remaining reservation and recorded usage, plus adjustments.
export function netCharges(rows: readonly { jobId: string; kind: keyof Charge; amountMicroUsd: number }[]): number {
  const byJob = new Map<string, Charge>();
  for (const row of rows) {
    const charge = byJob.get(row.jobId) ?? { reservation: 0, release: 0, usage: 0, adjustment: 0 };
    charge[row.kind] += row.amountMicroUsd;
    byJob.set(row.jobId, charge);
  }
  return [...byJob.values()].reduce(
    (total, charge) => total + Math.max(0, charge.reservation - charge.release, charge.usage) + charge.adjustment,
    0,
  );
}

export function allowanceRemaining(
  input: { db: Db; userId: string; now: Date; defaults: BudgetDefaults },
  settings = getBudgetSettings(input.db, input.defaults),
) {
  const dailyMicroUsd = dailyAllowance(input.db, input.userId, input.defaults);
  return {
    dailyMicroUsd,
    remainingMicroUsd: Math.max(
      0,
      dailyMicroUsd -
        charges(input.db, dayKey(input.now, settings.resetZone), input.userId) -
        draftCharges(input.db, input.now, settings.resetZone, input.userId),
    ),
    resetsAt: nextReset(input.now, settings.resetZone).toISOString(),
  };
}

export function remainingAllowancePercent({ dailyMicroUsd, remainingMicroUsd }: ReturnType<typeof allowanceRemaining>) {
  return dailyMicroUsd > 0 ? Math.min(100, Math.round((remainingMicroUsd / dailyMicroUsd) * 100)) : 0;
}

export function platformDayTotal(db: Db, now: Date, defaults: BudgetDefaults): number {
  const settings = getBudgetSettings(db, defaults);
  return charges(db, dayKey(now, settings.resetZone)) + draftCharges(db, now, settings.resetZone);
}

export function platformRemaining(db: Db, now: Date, defaults: BudgetDefaults): number {
  const settings = getBudgetSettings(db, defaults);
  return Math.max(0, settings.platformCapMicroUsd - platformDayTotal(db, now, defaults));
}
