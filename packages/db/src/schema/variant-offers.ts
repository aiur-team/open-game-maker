import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';
import { branches } from './design.js';
import { mergePlans } from './merges.js';

/**
 * A change a variant's maker offers back to the game it was copied from: a range of one of the copy's versions. The
 * original's owner takes it as a merge plan into a new version, or declines it.
 */
export const variantOffers = sqliteTable(
  'variant_offers',
  {
    id: text('id').primaryKey(),
    sourceGameId: text('source_game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    sourceBranchId: text('source_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    fromRev: integer('from_rev').notNull(),
    toRev: integer('to_rev').notNull(),
    targetGameId: text('target_game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    offeredBy: text('offered_by').notNull(),
    status: text('status', { enum: ['offered', 'taken', 'declined'] }).notNull(),
    targetBranchId: text('target_branch_id').references(() => branches.id, { onDelete: 'set null' }),
    mergePlanId: text('merge_plan_id').references(() => mergePlans.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull(),
    decidedAt: text('decided_at'),
  },
  (table) => [
    index('variant_offers_target_game_index').on(table.targetGameId, table.status),
    index('variant_offers_source_game_index').on(table.sourceGameId),
    check('variant_offers_range_check', sql`${table.fromRev} >= 1 AND ${table.toRev} >= ${table.fromRev}`),
    check('variant_offers_status_check', sql`${table.status} IN ('offered', 'taken', 'declined')`),
    check('variant_offers_distinct_games_check', sql`${table.sourceGameId} <> ${table.targetGameId}`),
  ],
);
