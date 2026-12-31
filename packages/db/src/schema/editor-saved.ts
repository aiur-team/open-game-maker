import { sql } from 'drizzle-orm';
import { check, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

/** What a game's makers saved by name in the editor: arena fights (#3717) and settings presets (#4442). */
export const editorSaved = sqliteTable(
  'editor_saved',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['preset', 'fight'] }).notNull(),
    id: text('id').notNull(),
    /** The settings list a preset belongs to; null for a fight. */
    list: text('list'),
    label: text('label').notNull(),
    /** JSON: a fight's placements, or a preset's values. */
    body: text('body').notNull(),
    createdBy: text('created_by').notNull(),
    updatedAt: text('updated_at').notNull(),
    /** Deleting only hides the entry, so it can be brought back. */
    deletedAt: text('deleted_at'),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.kind, table.id] }),
    check('editor_saved_kind_check', sql`${table.kind} in ('preset', 'fight')`),
  ],
);
