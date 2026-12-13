import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

/**
 * Named snapshots (#2330): a moment of play the host asked the running game to serialize, reopened by
 * `?build=<build_id>&snapshot=<id>`. Kept apart from `save_slots`, so a snapshot never is, or replaces, a player save.
 */
export const playSnapshots = sqliteTable(
  'play_snapshots',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    buildId: text('build_id').notNull(),
    saveSchemaVersion: integer('save_schema_version').notNull(),
    /** The serialized `SaveData.data` as JSON; the thumbnail is its own column so a list never reads payloads. */
    payload: text('payload').notNull(),
    name: text('name').notNull(),
    authorId: text('author_id').notNull(),
    thumbnail: text('thumbnail'),
    createdAt: text('created_at').notNull(),
    /** Captured design and access scope; private editor designs are restricted to editors. */
    playableDesign: text('playable_design'),
    /** Release active at capture, if the game uses the release gate. */
    playableReleaseId: text('playable_release_id'),
    /** True only when the captured design was visible to players. */
    playablePublic: integer('playable_public', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    index('play_snapshots_game_created_index').on(table.gameId, table.createdAt),
    check('play_snapshots_schema_check', sql`${table.saveSchemaVersion} >= 0`),
    check('play_snapshots_name_check', sql`length(${table.name}) BETWEEN 1 AND 80`),
  ],
);
