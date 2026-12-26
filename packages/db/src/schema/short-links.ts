import { sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

/** The page behind each `/s/<code>`: a path that the API built itself, never one that somebody sent. */
export const shortLinks = sqliteTable(
  'short_links',
  {
    code: text('code').primaryKey(),
    kind: text('kind', { enum: ['snapshot', 'task'] }).notNull(),
    /** Nothing for a task of the app itself. */
    gameId: text('game_id').references(() => games.id, { onDelete: 'cascade' }),
    /** The snapshot, or the task's number. The link ends with it. */
    targetId: text('target_id').notNull(),
    path: text('path').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('short_links_path_unique').on(table.path)],
);
