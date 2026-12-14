import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import { settlePublishedChanges } from '../../src/review-rounds/published-changed.js';
import { answerRound, getRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('settles a published review only after every represented ticket has a merged change', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'r',
    gameId: GAME,
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    sourceTickets: '["42","43"]',
    postedAt: '2026-01-01',
  });
  answerRound(deps.db, GAME, 'r', {
    verdict: 'needs_work',
    reReview: false,
    notes: 'blue',
    source: 'command',
    at: '2026-01-02',
  });
  const round = getRound(deps.db, GAME, 'r')!;
  const issues = { integrated: vi.fn().mockResolvedValue(true) };
  const add = (ticket: string, sha: string) => {
    deps.db
      .insert(schema.appMeta)
      .values([
        { key: `review:changed:r:${ticket}`, value: sha },
        { key: `review:changed-pr:r:${ticket}`, value: ticket },
      ])
      .run();
  };
  add('42', 'b'.repeat(40));
  await settlePublishedChanges(deps.db, round, 'owner/repo', issues);
  expect(getRound(deps.db, GAME, 'r')?.changedPerNotesSha).toBeNull();
  add('43', 'c'.repeat(40));
  issues.integrated.mockResolvedValueOnce(false);
  await settlePublishedChanges(deps.db, round, 'owner/repo', issues);
  expect(getRound(deps.db, GAME, 'r')?.changedPerNotesSha).toBeNull();
  await settlePublishedChanges(deps.db, round, 'owner/repo', issues);
  expect(getRound(deps.db, GAME, 'r')?.changedPerNotesSha).toBe('c'.repeat(40));
});
