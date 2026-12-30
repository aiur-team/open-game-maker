import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';
import { branches } from './design.js';
import { mergePlans } from './merges.js';
import { builds } from './releases.js';

/**
 * A change a fork's maker offers back to the game it was copied from: a range of one of the copy's versions. The
 * original's owner takes it as a merge plan into a new version, or declines it.
 */
export const forkOffers = sqliteTable(
  'fork_offers',
  {
    id: text('id').primaryKey(),
    sourceGameId: text('source_game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    sourceBranchId: text('source_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    fromRev: integer('from_rev').notNull(),
    /** One less than `fromRev` for an offer without a change of the design. */
    toRev: integer('to_rev').notNull(),
    sourceBaseBuildId: text('source_base_build_id').references(() => builds.id, { onDelete: 'set null' }),
    sourceBaseGitSha: text('source_base_git_sha'),
    sourceBuildId: text('source_build_id').references(() => builds.id, { onDelete: 'set null' }),
    sourceGitSha: text('source_git_sha'),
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
    /** JSON: the copy's changes the offer doesn't carry, as they were when it was made; null before this was recorded. */
    leftOut: text('left_out'),
    /** The commit that holds the offer; null when it only is a range of the copy's design changes (#4912). */
    offeredCommit: text('offered_commit'),
    /** Since when the original's repository has that commit; null while it stays with the copy. */
    broughtAt: text('brought_at'),
    /** JSON: what is in that commit, as it was when the offer was made. */
    contents: text('contents'),
  },
  (table) => [
    index('fork_offers_target_game_index').on(table.targetGameId, table.status),
    index('fork_offers_source_game_index').on(table.sourceGameId),
    check('fork_offers_range_check', sql`${table.fromRev} >= 1 AND ${table.toRev} >= ${table.fromRev} - 1`),
    check('fork_offers_status_check', sql`${table.status} IN ('offered', 'taken', 'declined')`),
    check('fork_offers_distinct_games_check', sql`${table.sourceGameId} <> ${table.targetGameId}`),
  ],
);
