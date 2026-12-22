import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { postRound } from '../../src/review-rounds/store.js';
import { ids, REPO, SHA, world } from '../builds/fixtures.js';

it('does not recheck retired reminders and backs off denied ticket lookups', async () => {
  const { deps } = world();
  const [githubOwner, githubRepo] = REPO.split('/');
  deps.db.update(schema.games).set({ githubOwner, githubRepo }).where(eq(schema.games.id, ids.game)).run();
  for (const [id, ticket, phase] of [
    ['retired', '12', 'mock'],
    ['unverified', '13', 'build'],
  ] as const)
    postRound(deps.db, {
      id,
      gameId: ids.game,
      track: 'art',
      phase,
      category: 'art',
      round: 1,
      ticket,
      sha: SHA,
      media: '[]',
      postedAt: '2026-01-01T00:00:00Z',
    });
  deps.db
    .insert(schema.reviewTaskRetirements)
    .values({
      id: 'retirement',
      gameId: ids.game,
      kind: 'round',
      itemId: 'retired',
      repo: REPO.toLowerCase(),
      ticket: '12',
      reason: 'ticket_closed',
      retiredAt: '2026-01-02T00:00:00Z',
    })
    .run();
  let now = Date.parse('2026-01-03T00:00:00Z');
  const mayRemind = vi.fn().mockResolvedValue(false);
  const sync = createReviewSync({
    db: deps.db,
    sqlite: deps.sqlite,
    now: () => now,
    mayRemind,
    issues: {
      held: vi.fn(),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
    },
    clientForGame: async () => ({ decisions: async () => [] }) as unknown as AiurClient,
    log: () => {},
  });
  await sync();
  now += 5_000;
  await sync();
  expect(mayRemind.mock.calls).toEqual([[`game:${ids.game}`, '13']]);
});
