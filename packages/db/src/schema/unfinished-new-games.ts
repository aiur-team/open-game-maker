import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { user } from './auth.js';

/** The New Game a maker has not finished: the wizard's picks and step, one per maker, for their other devices (#5135). */
export const unfinishedNewGames = sqliteTable('unfinished_new_games', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  /** Named by the device that saved it, so that one can tell its own copy from a later one. */
  version: text('version').notNull(),
  /** JSON that only the wizard reads. */
  picks: text('picks').notNull(),
  savedAt: text('saved_at').notNull(),
});
