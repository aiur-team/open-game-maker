import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';
import { releases } from './releases.js';

/** The design of each game's live version, as the app loads it (#3723): the only design prod can serve. */
export const publishedDesigns = sqliteTable('published_designs', {
  gameId: text('game_id')
    .primaryKey()
    .references(() => games.id, { onDelete: 'cascade' }),
  releaseId: text('release_id')
    .notNull()
    .references(() => releases.id, { onDelete: 'cascade' }),
  buildId: text('build_id').notNull(),
  designJson: text('design_json').notNull(),
});

/**
 * Prod: the design of a version a newer release replaced, kept while a room open on it may still load it (#4303). Only
 * the room's seated players get it, and only for the room hold (`ROOM_BUILD_HOLD_MS` after `replaced_at`); later rows
 * are deleted. A table of its own, so code that knows only `published_designs` runs unchanged.
 */
export const replacedPublishedDesigns = sqliteTable(
  'replaced_published_designs',
  {
    releaseId: text('release_id')
      .primaryKey()
      .references(() => releases.id, { onDelete: 'cascade' }),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    buildId: text('build_id').notNull(),
    designJson: text('design_json').notNull(),
    replacedAt: text('replaced_at').notNull(),
  },
  (table) => [
    index('replaced_published_designs_build_index').on(table.gameId, table.buildId),
    index('replaced_published_designs_replaced_at_index').on(table.replacedAt),
  ],
);
