import { and, eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import type { ReviewRound } from './store.js';

export const reworkMarker = (roundId: string) => `<!-- gm-review-verdict:${roundId} -->`;

export function reviewInstruction(round: ReviewRound): string {
  return round.reReview === false
    ? 'Re-review: unchecked. If the requested changes are clear, implement them and run gm review changed <ticket> <round-id> <commit-sha> <pr-number>; add "Changed per notes: <round-id>" to the PR body, and keep that PR limited to these notes; otherwise post a new review round.'
    : 'Re-review: required. Implement the changes and post a new review round.';
}

export type ReworkDelivery = {
  // Null means the lookup succeeded and neither queued input nor latest rework contains the marker.
  // A found marker may precede a run, in which case runId remains null and the next pass looks again.
  findMarker(
    ticket: string,
    marker: string,
  ): Promise<{ runId: string | null; pending?: boolean; terminal?: boolean } | null>;
  /** Returns a terminal replacement conversation run id instead of waiting for the closed ticket's transcript. */
  rework(ticket: string, reason: string, round: ReviewRound): Promise<string | void>;
};

export async function dispatchRework(
  db: Db,
  round: ReviewRound,
  delivery: ReworkDelivery,
  now: () => string,
  approvedReason?: string,
): Promise<'pending' | 'consumed'> {
  if (round.verdict !== 'needs_work' && !(round.verdict === 'approved' && approvedReason))
    throw new Error('not_a_rework_verdict');
  db.insert(schema.reviewDispatchIntents)
    .values({ roundId: round.id, ticket: round.ticket, state: 'dispatching', createdAt: now() })
    .onConflictDoNothing()
    .run();
  const intent = db
    .select()
    .from(schema.reviewDispatchIntents)
    .where(eq(schema.reviewDispatchIntents.roundId, round.id))
    .get();
  if (!intent || intent.ticket !== round.ticket) throw new Error('review_intent_mismatch');
  if (intent.state === 'consumed') return 'consumed';
  const marker = reworkMarker(round.id);
  const reason = `${marker}\n${approvedReason ?? round.notes ?? ''}${approvedReason ? '' : `\nReview round: ${round.id}\n${reviewInstruction(round)}`}\n<!-- gm-review-end -->`;
  // A confirmed dispatch is checkpointed so the receipt's 24-hour expiry cannot queue it again.
  if (intent.state === 'dispatching') {
    try {
      const replacementRun = await delivery.rework(round.ticket, reason, round);
      if (replacementRun) {
        db.transaction((tx) => {
          tx.update(schema.reviewRounds)
            .set({ consumedByRun: replacementRun, consumedAt: now() })
            .where(and(eq(schema.reviewRounds.id, round.id), eq(schema.reviewRounds.gameId, round.gameId)))
            .run();
          tx.update(schema.reviewDispatchIntents)
            .set({ state: 'consumed', runId: replacementRun })
            .where(eq(schema.reviewDispatchIntents.roundId, round.id))
            .run();
        });
        return 'consumed';
      }
    } catch (error) {
      // A queued marker alone does not prove the state transition succeeded; a consuming turn does.
      if (!(await delivery.findMarker(round.ticket, marker))?.runId) throw error;
    }
    db.update(schema.reviewDispatchIntents)
      .set({ state: 'delivered' })
      .where(eq(schema.reviewDispatchIntents.roundId, round.id))
      .run();
  }
  let found = await delivery.findMarker(round.ticket, marker);
  if (found?.terminal) {
    const replacementRun = await delivery.rework(round.ticket, reason, round);
    if (replacementRun) {
      db.transaction((tx) => {
        tx.update(schema.reviewRounds)
          .set({ consumedByRun: replacementRun, consumedAt: now() })
          .where(and(eq(schema.reviewRounds.id, round.id), eq(schema.reviewRounds.gameId, round.gameId)))
          .run();
        tx.update(schema.reviewDispatchIntents)
          .set({ state: 'consumed', runId: replacementRun })
          .where(eq(schema.reviewDispatchIntents.roundId, round.id))
          .run();
      });
      return 'consumed';
    }
    found = await delivery.findMarker(round.ticket, marker);
  }
  if (!found?.runId) return 'pending';
  const runId = found.runId;
  db.transaction((tx) => {
    tx.update(schema.reviewRounds)
      .set({ consumedByRun: runId, consumedAt: now() })
      .where(and(eq(schema.reviewRounds.id, round.id), eq(schema.reviewRounds.gameId, round.gameId)))
      .run();
    tx.update(schema.reviewDispatchIntents)
      .set({ state: 'consumed', runId })
      .where(eq(schema.reviewDispatchIntents.roundId, round.id))
      .run();
  });
  return 'consumed';
}
