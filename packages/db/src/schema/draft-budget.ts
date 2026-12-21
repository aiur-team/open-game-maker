import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Kept after draft deletion so past spend remains attributable to the account.
export const draftBudget = sqliteTable(
  'draft_budget',
  {
    draftId: text('draft_id').primaryKey(),
    userId: text('user_id').notNull(),
    capMicroUsd: integer('cap_micro_usd').notNull(),
    startedAt: text('started_at').notNull(),
    settledAt: text('settled_at'),
    legacyAccounting: integer('legacy_accounting', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [index('draft_budget_owner').on(table.userId), check('draft_budget_cap', sql`${table.capMicroUsd} > 0`)],
);

// Reserve the worst-case charge when a turn starts, then replace it with its measured cost.
// The budget row outlives the draft itself, so these charges survive abandonment and promotion.
export const draftTurnCharges = sqliteTable(
  'draft_turn_charges',
  {
    id: text('id').primaryKey(),
    draftId: text('draft_id')
      .notNull()
      .references(() => draftBudget.draftId),
    startedAt: text('started_at').notNull(),
    costMicroUsd: integer('cost_micro_usd').notNull(),
  },
  (table) => [
    index('draft_turn_charges_draft').on(table.draftId),
    index('draft_turn_charges_started').on(table.startedAt),
    check('draft_turn_charges_cost', sql`${table.costMicroUsd} >= 0`),
  ],
);
