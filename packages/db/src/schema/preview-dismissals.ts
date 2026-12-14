import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { games } from './accounts.js';

/** Standalone previews have no review-round row, so their dismissals have their own outbox. */
export const previewDismissals = sqliteTable('preview_dismissals', {
  buildId: text('build_id').primaryKey(),
  gameId: text('game_id')
    .notNull()
    .references(() => games.id, { onDelete: 'cascade' }),
  ticket: text('ticket').notNull(),
  dismissedAt: text('dismissed_at').notNull(),
  deliveredAt: text('delivered_at'),
});
