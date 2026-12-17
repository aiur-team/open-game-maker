import type { Decision } from '@ogm/aiur-client';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { assignRoundCommand } from '../review-rounds/command-ownership.js';
import { verdictOf } from '../review-rounds/command-verdicts.js';
import type { ReviewRound } from '../review-rounds/store.js';

export function roundAlreadyHandled(db: Db, roundId: string): boolean {
  return Boolean(
    db.select().from(schema.reviewDismissals).where(eq(schema.reviewDismissals.roundId, roundId)).get() ||
    db.select().from(schema.olderReviewFeedback).where(eq(schema.olderReviewFeedback.roundId, roundId)).get(),
  );
}

export function assignCommandAnswer(
  db: Db,
  round: ReviewRound | null | undefined,
  decision: Decision,
  ownerId: string,
  principal: string,
  option: string | undefined,
  response: string | undefined,
): 'round' | 'direct' | undefined {
  if (!round || round.ticket !== decision.ticket.identifier) return undefined;
  const verdict = verdictOf(
    {
      ...decision,
      active_answer: null,
      answer: {
        actor: { kind: 'operator', id: principal },
        ...(option ? { option_id: option } : { custom_response: response }),
      },
    },
    ownerId,
  );
  if (!verdict) return undefined;
  return assignRoundCommand(db, round.gameId, round.id, decision.decision_id) ? 'round' : 'direct';
}
