import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import { getRound, latestPublishedPrototypeRound, latestRoundForTicket, normalizedVerdict } from './store.js';

/** Persist feedback without changing the active round or its workflow. Caller owns the transaction. */
export function recordOlderFeedback(
  db: Db,
  gameId: string,
  roundId: string,
  answer: { verdict: 'approved' | 'needs_work' | 'kill'; note?: string | null; reReview?: boolean },
): boolean {
  const round = getRound(db, gameId, roundId);
  if (
    !round ||
    round.verdict ||
    db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, roundId)).get()
  )
    return false;
  const latest =
    round.track === 'prototype-publish'
      ? latestPublishedPrototypeRound(db, gameId)
      : latestRoundForTicket(db, gameId, round.ticket);
  if (latest?.id === roundId) return false;
  const verdict = normalizedVerdict(round, {
    verdict: answer.verdict,
    notes: answer.note ?? null,
    reReview: answer.reReview,
  });
  db.insert(schema.olderReviewFeedback)
    .values({
      roundId,
      verdict,
      notes: answer.note ?? null,
      reReview: answer.reReview ?? null,
      answeredAt: new Date().toISOString(),
    })
    .onConflictDoNothing()
    .run();
  const feedback = db
    .select()
    .from(schema.olderReviewFeedback)
    .where(eq(schema.olderReviewFeedback.roundId, roundId))
    .get();
  return (
    feedback?.verdict === verdict &&
    feedback.notes === (answer.note ?? null) &&
    feedback.reReview === (answer.reReview ?? null)
  );
}
