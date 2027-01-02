import type { Decision } from '@ogm/aiur-client';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { assignRoundCommand, releaseRoundCommand } from '../review-rounds/command-ownership.js';
import { verdictOf } from '../review-rounds/command-verdicts.js';
import type { ReviewRound } from '../review-rounds/store.js';
import type { AppDeps } from '../app/types.js';
import type { Owned } from '../games/games.js';
import { userHasOwnerRights } from '../games/review-admin.js';
import { discardAdvance } from './advance.js';
import { discardReviewDelivery } from './review-delivery.js';

export function releaseCommandAttempt(
  deps: AppDeps,
  gameId: string,
  roundId: string | undefined,
  decisionId: string,
  version: number,
  deliveryId?: string,
  advanceId?: string,
): void {
  deps.db.transaction((tx) => {
    if (roundId)
      releaseRoundCommand(tx, gameId, roundId, decisionId, {
        exclude: [deliveryId, advanceId].filter((id): id is string => Boolean(id)),
        version,
      });
    const scoped = { ...deps, db: tx };
    if (deliveryId) discardReviewDelivery(scoped, deliveryId);
    if (advanceId) discardAdvance(scoped, advanceId);
  });
}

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
  game: Owned,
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
    (userId) => userHasOwnerRights(db, game, userId),
  );
  if (!verdict) return undefined;
  return assignRoundCommand(db, round.gameId, round.id, decision.decision_id) ? 'round' : 'direct';
}
