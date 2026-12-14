import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { reviewRounds } from './review-rounds.js';

/** Feedback on an older round is delivered to the worker without advancing a newer round. */
export const olderReviewFeedback = sqliteTable('older_review_feedback', {
  roundId: text('round_id')
    .primaryKey()
    .references(() => reviewRounds.id, { onDelete: 'cascade' }),
  verdict: text('verdict', { enum: ['approved', 'needs_work', 'kill'] }).notNull(),
  notes: text('notes'),
  reReview: integer('re_review', { mode: 'boolean' }),
  answeredAt: text('answered_at').notNull(),
  deliveredAt: text('delivered_at'),
});
