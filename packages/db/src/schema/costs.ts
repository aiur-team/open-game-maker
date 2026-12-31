import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * The last bill reading per provider (#3721), one row each, written by the hourly schedule. `spent_micro_usd` is null
 * when the provider gave no readable bill, never zero for that. A failed read changes only the last three columns, so the
 * figure keeps the age in `read_at`; `next_try_at` survives a restart, so a restart never reads a provider early.
 */
export const costReadings = sqliteTable(
  'cost_readings',
  {
    provider: text('provider').primaryKey(),
    basis: text('basis', { enum: ['reported', 'estimated'] }),
    spentMicroUsd: integer('spent_micro_usd'),
    /** The part of the spend that does not grow during the period, such as a plan's fee; the forecast adds it once. */
    fixedMicroUsd: integer('fixed_micro_usd').notNull().default(0),
    periodStart: text('period_start'),
    periodEnd: text('period_end'),
    readAt: text('read_at'),
    failedAt: text('failed_at'),
    failures: integer('failures').notNull().default(0),
    nextTryAt: text('next_try_at').notNull(),
  },
  (table) => [
    check('cost_readings_amounts', sql`coalesce(${table.spentMicroUsd}, 0) >= 0 AND ${table.fixedMicroUsd} >= 0`),
    check(
      'cost_readings_figure',
      sql`${table.spentMicroUsd} IS NULL OR (${table.basis} IS NOT NULL AND ${table.periodStart} IS NOT NULL AND ${table.periodEnd} IS NOT NULL AND ${table.readAt} IS NOT NULL)`,
    ),
  ],
);
