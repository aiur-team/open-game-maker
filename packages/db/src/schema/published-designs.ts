import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
