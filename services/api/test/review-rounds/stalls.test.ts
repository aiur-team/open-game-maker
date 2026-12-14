import { expect, it } from 'vitest';
import { schema } from '@ogm/db';

import { missingOpenRounds, reviewStalls } from '../../src/review-rounds/stalls.js';
import { answerRound, consumeRound, markReminded, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('lists an overdue worker until a new round arrives, and never treats a reminder as a verdict', () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const first = {
    id: 'first',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art' as const,
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  };
  postRound(deps.db, first);
  answerRound(deps.db, GAME, first.id, {
    verdict: 'needs_work',
    notes: 'fix it',
    source: 'preview',
    at: '2026-01-01T01:00:00Z',
  });
  consumeRound(deps.db, GAME, first.id, 'run-1', '2026-01-01T01:00:00Z');
  expect(reviewStalls(deps.db, Date.parse('2026-01-01T06:59:59Z')).worker).toHaveLength(0);
  expect(reviewStalls(deps.db, Date.parse('2026-01-01T07:00:00Z')).worker.map((row) => row.id)).toEqual(['first']);
  postRound(deps.db, { ...first, id: 'second', round: 2, postedAt: '2026-01-01T07:00:00Z' });
  expect(reviewStalls(deps.db, Date.parse('2026-01-02T07:00:00Z'))).toMatchObject({
    worker: [],
    creator: [{ id: 'second', verdict: null }],
  });
  expect(markReminded(deps.db, 'second', '2026-01-02T06:59:59Z')).toBe(false);
  expect(markReminded(deps.db, 'second', '2026-01-02T07:00:00Z')).toBe(true);
  expect(markReminded(deps.db, 'second', '2026-01-02T08:00:00Z')).toBe(false);
  expect(reviewStalls(deps.db, Date.parse('2026-01-02T08:00:00Z')).creator).toEqual([]);
  expect(
    deps.db
      .select()
      .from(schema.reviewRounds)
      .all()
      .find((round) => round.id === 'second')?.verdict,
  ).toBeNull();
});

it('identifies a human-review owner who has not posted an open round', () => {
  const owner = { gameId: GAME, track: 'art', phase: 'concept', ticket: '42', status: 'human-review' };
  expect(missingOpenRounds([], [owner])).toEqual([owner]);
  expect(missingOpenRounds([], [{ ...owner, status: 'in-progress' }])).toEqual([]);
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'round',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  expect(missingOpenRounds(deps.db.select().from(schema.reviewRounds).all(), [owner])).toEqual([]);
});

it('does not remind creators about dismissed rounds or delivered older feedback', () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const round = {
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art' as const,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  };
  postRound(deps.db, { ...round, id: 'dismissed', round: 1 });
  postRound(deps.db, { ...round, id: 'feedback', round: 2 });
  deps.db.insert(schema.reviewDismissals).values({ roundId: 'dismissed', dismissedAt: '2026-01-01T01:00:00Z' }).run();
  deps.db
    .insert(schema.olderReviewFeedback)
    .values({ roundId: 'feedback', verdict: 'approved', answeredAt: '2026-01-01T01:00:00Z' })
    .run();
  expect(reviewStalls(deps.db, Date.parse('2026-01-03T00:00:00Z')).creator).toEqual([]);
});

it('does not request a new round for an applied unchecked verdict', () => {
  const owner = { gameId: GAME, track: 'art', phase: 'concept', ticket: '42', status: 'human-review' };
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'round',
    gameId: GAME,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01',
  });
  answerRound(deps.db, GAME, 'round', {
    verdict: 'needs_work',
    reReview: false,
    notes: 'blue',
    source: 'command',
    at: '2026-01-02',
  });
  consumeRound(deps.db, GAME, 'round', 'run', '2026-01-03');
  deps.db
    .update(schema.reviewRounds)
    .set({ changedPerNotesSha: 'b'.repeat(40) })
    .run();
  const rounds = deps.db.select().from(schema.reviewRounds).all();
  expect(missingOpenRounds(rounds, [owner])).toEqual([]);
  expect(missingOpenRounds([{ ...rounds[0]!, reReview: true }], [owner])).toEqual([owner]);
});
