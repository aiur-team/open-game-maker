import { sql } from 'drizzle-orm';
import { check, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

/** What was saved in the editor and isn't in the game's repository yet (#4912). A row leaves with its commit. */
export const uncommittedSaves = sqliteTable(
  'uncommitted_saves',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    /** A scene stands for its document, history and settings. */
    kind: text('kind', { enum: ['scene', 'preset', 'fight'] }).notNull(),
    id: text('id').notNull(),
    /** New with every save, so that a commit ends only the wait of what it holds. */
    save: text('save').notNull(),
    /** The first save that waits. */
    since: text('since').notNull(),
    /** The newest one. */
    savedAt: text('saved_at').notNull(),
    /** When the operator was told that it waits for too long. */
    toldAt: text('told_at'),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.kind, table.id] }),
    check('uncommitted_saves_kind_check', sql`${table.kind} in ('scene', 'preset', 'fight')`),
  ],
);
