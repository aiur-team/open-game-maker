import { schema, type Db } from '@ogm/db';
import { like } from 'drizzle-orm';

import type { ReviewRound } from './store.js';

const SIX_HOURS = 6 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

// A later submission for the same phase ends a worker stall, regardless of that new round's verdict.
export function reviewStalls(
  db: Db,
  now: number,
): { worker: ReviewRound[]; creator: ReviewRound[]; missing: unknown[] } {
  const rounds = db.select().from(schema.reviewRounds).all();
  const answered = new Set(
    [
      ...db.select({ roundId: schema.reviewDismissals.roundId }).from(schema.reviewDismissals).all(),
      ...db.select({ roundId: schema.olderReviewFeedback.roundId }).from(schema.olderReviewFeedback).all(),
    ].map(({ roundId }) => roundId),
  );
  const latest = new Map<string, number>();
  const latestPublished = new Map<string, ReviewRound>();
  for (const round of rounds) {
    const key = JSON.stringify([round.gameId, round.track, round.phase]);
    latest.set(key, Math.max(latest.get(key) ?? 0, round.round));
    if (round.track === 'prototype-publish') {
      const prior = latestPublished.get(round.gameId);
      if (!prior || Date.parse(round.postedAt) > Date.parse(prior.postedAt)) latestPublished.set(round.gameId, round);
    }
  }
  const missing = db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, 'review:missing:%'))
    .all()
    .map((row) => JSON.parse(row.value) as unknown);
  return {
    missing,
    worker: rounds.filter((round) => {
      if (round.track === 'prototype-publish') return false;
      const key = JSON.stringify([round.gameId, round.track, round.phase]);
      return (
        round.verdict === 'needs_work' &&
        !round.changedPerNotesSha &&
        round.consumedAt !== null &&
        now - Date.parse(round.consumedAt) >= SIX_HOURS &&
        latest.get(key) === round.round
      );
    }),
    creator: rounds.filter(
      (round) =>
        round.verdict === null &&
        !answered.has(round.id) &&
        round.remindedAt === null &&
        now - Date.parse(round.postedAt) >= DAY &&
        (round.track !== 'prototype-publish' || latestPublished.get(round.gameId)?.id === round.id),
    ),
  };
}

export type ReviewOwner = { gameId: string; track: string; phase: string; ticket: string; status: string };

// A finished worker turn in review must leave an unanswered round for its own phase.
export function missingOpenRounds(rounds: readonly ReviewRound[], owners: readonly ReviewOwner[]): ReviewOwner[] {
  return owners.filter((owner) => {
    if (owner.status !== 'human-review') return false;
    const latest = rounds
      .filter(
        (round) =>
          round.gameId === owner.gameId &&
          round.track === owner.track &&
          round.phase === owner.phase &&
          round.ticket === owner.ticket,
      )
      .sort((a, b) => b.round - a.round)[0];
    return (
      !latest ||
      (latest.verdict !== null &&
        !(
          latest.verdict === 'needs_work' &&
          latest.reReview === false &&
          latest.changedPerNotesSha &&
          latest.consumedByRun
        ))
    );
  });
}
