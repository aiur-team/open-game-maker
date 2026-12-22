import { schema } from '@ogm/db';
import { asc, eq, inArray, sql } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { qaEmails } from '../auth/qa-accounts.js';
import type { BudgetAccountRow, BudgetOverview } from '../admin/shapes.js';
import { SLOT_STATES } from '../jobs/state.js';
import { allowanceRemaining, platformDayTotal } from './allowance.js';
import { nextReset } from './reset.js';
import { getBudgetSettings, type BudgetDefaults } from './settings.js';

export const budgetDefaults = (deps: AppDeps): BudgetDefaults => ({
  dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
  defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
  resetZone: deps.config.resetZoneDefault,
});

// Budgets are per account (core#2272): every allow-list account that has signed up.
export function budgetAccounts(deps: AppDeps, now: Date): BudgetAccountRow[] {
  const qa = qaEmails(deps.db);
  return deps.db
    .select({ userId: schema.user.id, email: schema.allowedUsers.email, role: schema.allowedUsers.role })
    .from(schema.allowedUsers)
    .innerJoin(schema.user, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
    .orderBy(asc(schema.allowedUsers.addedAt), asc(schema.allowedUsers.email))
    .all()
    .filter((account) => !qa.has(account.email))
    .map((account) => {
      const { dailyMicroUsd, remainingMicroUsd } = allowanceRemaining({
        db: deps.db,
        userId: account.userId,
        now,
        defaults: budgetDefaults(deps),
      });
      return { ...account, dailyMicroUsd, remainingMicroUsd };
    });
}

export function budgetAccount(deps: AppDeps, userId: string): { userId: string } | undefined {
  return deps.db
    .select({ userId: schema.user.id })
    .from(schema.user)
    .innerJoin(schema.allowedUsers, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
    .where(eq(schema.user.id, userId))
    .get();
}

export function budgetOverview(deps: AppDeps, now: Date): BudgetOverview {
  const settings = getBudgetSettings(deps.db, budgetDefaults(deps));
  const held = deps.db
    .select({ slot: schema.jobs.slot, count: sql<number>`count(*)` })
    .from(schema.jobs)
    .where(inArray(schema.jobs.state, SLOT_STATES))
    .groupBy(schema.jobs.slot)
    .all();
  const inUse = { new_game: 0, edit: 0 };
  for (const row of held) inUse[row.slot] = row.count;
  const queued = deps.db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(eq(schema.jobs.state, 'queued'))
    .orderBy(asc(schema.jobs.createdAt))
    .all()
    .map((job) => job.id);
  return {
    dayMicroUsd: platformDayTotal(deps.db, now, budgetDefaults(deps)),
    platformCapMicroUsd: settings.platformCapMicroUsd,
    resetsAt: nextReset(now, settings.resetZone).toISOString(),
    unitLabel: settings.unitLabel,
    microUsdPerUnit: settings.microUsdPerUnit,
    slots: settings.slots,
    inUse,
    queued,
    accounts: budgetAccounts(deps, now),
  };
}
