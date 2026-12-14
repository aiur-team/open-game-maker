import type { BudgetSettings } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';

export type BudgetDefaults = {
  dailyAllowanceMicroUsd: number;
  resetZone: string;
  defaultAllowanceConfigured?: boolean;
  creatorJobLimit?: number;
};

// Legacy cost caps remain effective only when an admin has explicitly configured them.
export const BUDGET_SETTINGS_ID = 'instance';

export function hasExplicitAllowance(db: Db, userId: string): boolean {
  return (
    db
      .select({ userId: schema.allowances.userId })
      .from(schema.allowances)
      .where(eq(schema.allowances.userId, userId))
      .get() !== undefined
  );
}

export function hasExplicitPlatformCap(db: Db): boolean {
  const row = db
    .select({ cap: schema.budgetSettings.platformCapMicroUsd })
    .from(schema.budgetSettings)
    .where(eq(schema.budgetSettings.id, BUDGET_SETTINGS_ID))
    .get();
  return row?.cap != null;
}

export function dailyAllowance(db: Db, userId: string, defaults: BudgetDefaults): number {
  return (
    db
      .select({ dailyMicroUsd: schema.allowances.dailyMicroUsd })
      .from(schema.allowances)
      .where(eq(schema.allowances.userId, userId))
      .get()?.dailyMicroUsd ?? defaults.dailyAllowanceMicroUsd
  );
}

// The instance's budget settings; budgets are per account, with no family (core#2272).
export function getBudgetSettings(db: Db, defaults: BudgetDefaults): BudgetSettings {
  const stored = db.select().from(schema.budgetSettings).where(eq(schema.budgetSettings.id, BUDGET_SETTINGS_ID)).get();
  // Without a configured cap the platform cap is the sum of every signed-up allow-list account's allowance.
  const accounts = db
    .select({ dailyMicroUsd: schema.allowances.dailyMicroUsd })
    .from(schema.allowedUsers)
    .innerJoin(schema.user, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
    .leftJoin(schema.allowances, eq(schema.allowances.userId, schema.user.id))
    .all();
  const defaultPlatformCap = Math.max(
    defaults.dailyAllowanceMicroUsd,
    accounts.reduce((total, account) => total + (account.dailyMicroUsd ?? defaults.dailyAllowanceMicroUsd), 0),
  );

  return {
    resetZone: stored?.resetZone ?? defaults.resetZone,
    unitLabel: stored?.unitLabel ?? 'energy',
    microUsdPerUnit: stored?.microUsdPerUnit ?? 100_000,
    platformCapMicroUsd: stored?.platformCapMicroUsd ?? defaultPlatformCap,
    slots: { new_game: stored?.slotsNewGame ?? 1, edit: stored?.slotsEdit ?? 3 },
    hardCapMultiplier: stored?.hardCapMultiplier ?? 1,
  };
}
