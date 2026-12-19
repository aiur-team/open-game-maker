import type { AiurClient } from '@ogm/aiur-client';
import { decisionKeyMarker } from '@ogm/contracts';
import { expect, it } from 'vitest';
import { syncCommandVerdicts } from '../../src/review-rounds/command-verdicts.js';
import { getRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, OWNER, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('records a linked published-build Command verdict on its latest round', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  postRound(deps.db, {
    id: 'published',
    gameId: GAME,
    track: 'prototype-publish',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  const client = {
    decisions: async () => [
      {
        ticket: { identifier: '42' },
        created_at: '2026-01-01T01:00:00Z',
        context: { long_context_markdown: decisionKeyMarker('published') },
        answer: { selected_option_id: 'approved', actor: { kind: 'operator', id: OWNER } },
      },
    ],
  } as unknown as AiurClient;
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => '2026-01-02T00:00:00Z',
    () => {},
  );
  expect(getRound(deps.db, GAME, 'published')).toMatchObject({ verdict: 'approved', verdictSource: 'command' });
});
