import { sql } from 'drizzle-orm';
import { check, index, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

/**
 * Frame timing summaries from players' devices (#4305). They ride in the play-events batch and keep the play events'
 * identity columns, retention and deletion, but live in their own table so adding them changed no existing table.
 */
export const creatorFrameStats = sqliteTable(
  'creator_frame_stats',
  {
    id: text('id').primaryKey(),
    ts: text('ts').notNull(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    branchId: text('branch_id').notNull(),
    releaseId: text('release_id'),
    env: text('env', { enum: ['draft', 'published'] }).notNull(),
    pseudoUserId: text('pseudo_user_id').notNull(),
    sessionId: text('session_id').notNull(),
    propsJson: text('props_json').notNull(),
  },
  (table) => [
    index('creator_frame_stats_game_ts_idx').on(table.gameId, table.ts),
    index('creator_frame_stats_game_pseudo_idx').on(table.gameId, table.pseudoUserId),
    index('creator_frame_stats_ts_idx').on(table.ts),
    check('creator_frame_stats_env_check', sql`${table.env} IN ('draft', 'published')`),
    check(
      'creator_frame_stats_props_check',
      sql`json_valid(${table.propsJson}) AND length(CAST(${table.propsJson} AS BLOB)) <= 1024`,
    ),
  ],
);
