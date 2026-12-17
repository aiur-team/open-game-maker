import type { Decision } from '@ogm/aiur-client';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { ReviewDelivery } from '../commands/review-delivery.js';
import { getRound, type ReviewRound } from './store.js';
import { latestTaskRound } from './task-links.js';

const keyFor = (gameId: string, roundId: string) =>
  `review:command-verdict:${Buffer.from(JSON.stringify([gameId, roundId])).toString('base64url')}`;

// Called in the same transaction that first records the round verdict.
export function recordRoundCommandVerdict(db: Db, round: ReviewRound, decision: Decision): void {
  const answer = decision.active_answer ?? decision.answer;
  if (!answer) return;
  db.insert(schema.appMeta)
    .values({
      key: keyFor(round.gameId, round.id),
      value: JSON.stringify({
        decisionId: decision.decision_id,
        actor: answer.actor,
        option: answer.selected_option_id ?? answer.option_id ?? answer.option,
        response: answer.custom_response,
      }),
    })
    .onConflictDoNothing()
    .run();
}

export function roundOwnerDeliveryState(db: Db, input: ReviewDelivery): 'pending' | 'owned' | 'direct' {
  if ((!input.roundOwnerFallback && !input.linkedRoundAnswer) || input.source.kind !== 'game' || !input.reviewRoundId)
    return 'direct';
  const round = getRound(db, input.source.id, input.reviewRoundId);
  const value = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, keyFor(input.source.id, input.reviewRoundId)))
    .get()?.value;
  try {
    const recorded = value
      ? (JSON.parse(value) as {
          decisionId?: string;
          actor?: { kind?: string; id?: string };
          option?: string;
          response?: string;
        })
      : null;
    if (
      recorded?.decisionId === input.decisionId &&
      recorded.actor?.kind === 'operator' &&
      recorded.actor.id === input.principal &&
      (input.option ? recorded.option === input.option : recorded.response === input.response)
    )
      return 'owned';
  } catch {
    /* Invalid provenance cannot suppress feedback. */
  }
  if (!input.roundOwnerFallback) return 'direct';
  if (
    !round ||
    round.ticket !== input.ticket ||
    round.verdict ||
    latestTaskRound(db, round)?.id !== round.id ||
    db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, round.id)).get() ||
    db.select().from(schema.olderReviewFeedback).where(eq(schema.olderReviewFeedback.roundId, round.id)).get()
  )
    return 'direct';
  return 'pending';
}
