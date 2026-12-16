import { AiurUnavailableError, type AiurClient, type Decision } from '@ogm/aiur-client';
import { decisionKeyMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { createReviewSync } from '../../src/review-rounds/runner.js';
import { getRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, NOW, OWNER, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('backs off unavailable verdict requests per game and ticket while other polls continue', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const otherGame = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e02';
  deps.db
    .insert(schema.games)
    .values({
      id: otherGame,
      ownerId: OWNER,
      title: 'Other game',
      slug: 'other-game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: NOW,
    })
    .run();
  const round = {
    track: 'art',
    phase: 'concept',
    category: 'art' as const,
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: NOW,
  };
  postRound(deps.db, { ...round, id: 'old', gameId: GAME, ticket: '42', round: 1 });
  postRound(deps.db, { ...round, id: 'new', gameId: GAME, ticket: '42', round: 2 });
  postRound(deps.db, {
    ...round,
    id: 'other-ticket',
    gameId: GAME,
    ticket: '43',
    track: 'sound',
    phase: 'cue',
    category: 'sound',
    round: 1,
  });
  postRound(deps.db, { ...round, id: 'other-game', gameId: otherGame, ticket: '42', round: 1 });
  let offline = true;
  const answered = (id: string) =>
    ({
      ticket: { identifier: '42' },
      created_at: NOW,
      context: { long_context_markdown: decisionKeyMarker(id) },
      answer: { selected_option_id: 'approved', actor: { kind: 'operator', id: OWNER } },
    }) as unknown as Decision;
  const decisions = vi.fn(async ({ ticket }: { ticket: string }) => {
    if (ticket === '43') throw new Error('invalid_decision_data');
    if (offline) throw new AiurUnavailableError('fixture', new Error('offline'));
    return [answered('old'), answered('new')];
  });
  const otherDecisions = vi.fn(async () => []);
  const clientForGame = async (gameId: string) =>
    ({ decisions: gameId === GAME ? decisions : otherDecisions }) as unknown as AiurClient;
  const issues = {
    held: vi.fn(),
    legacyStarted: vi.fn(),
    integrated: vi.fn(),
    setFidelity: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
  };
  let now = 0;
  const sync = createReviewSync({ db: deps.db, issues, clientForGame, log: () => {}, now: () => now });
  const callsFor = (ticket: string) => decisions.mock.calls.filter(([query]) => query.ticket === ticket).length;

  await sync();
  expect(callsFor('42')).toBe(1);
  expect(callsFor('43')).toBe(1);
  expect(otherDecisions).toHaveBeenCalledTimes(1);
  now = 5_000;
  await sync();
  expect(callsFor('42')).toBe(1);
  expect(callsFor('43')).toBe(2);
  expect(otherDecisions).toHaveBeenCalledTimes(2);

  offline = false;
  now = 30_000;
  await sync();
  expect(callsFor('42')).toBe(2);
  expect(callsFor('43')).toBe(3);
  expect(otherDecisions).toHaveBeenCalledTimes(3);
  expect(getRound(deps.db, GAME, 'new')?.verdict).toBe('approved');
  expect(
    deps.db.select().from(schema.olderReviewFeedback).where(eq(schema.olderReviewFeedback.roundId, 'old')).get(),
  ).toMatchObject({ verdict: 'approved' });
});
