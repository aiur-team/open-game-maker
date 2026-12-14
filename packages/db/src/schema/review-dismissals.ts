import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { reviewRounds } from './review-rounds.js';

// Durable outbox for a dismissed review; delivery can be retried after a restart.
export const reviewDismissals = sqliteTable('review_dismissals', {
  roundId: text('round_id')
    .primaryKey()
    .references(() => reviewRounds.id, { onDelete: 'cascade' }),
  dismissedAt: text('dismissed_at').notNull(),
  deliveredAt: text('delivered_at'),
});
