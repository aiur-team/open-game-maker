import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { deliverySourceMatches } from '../../src/review-rounds/delivery-source.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';
import { asUser } from '../helpers.js';
import { ids, world } from '../builds/fixtures.js';
import roundRoutes from '../../src/review-rounds/routes.js';
import { configured } from '../commands/review-delivery-fixtures.js';

it('retries a dismissed verdict until the worker message is confirmed', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  configured(deps, GAME);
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
  deps.db.insert(schema.reviewDismissals).values({ roundId: 'round', dismissedAt: '2026-01-01T01:00:00Z' }).run();
  expect(
    answerRound(deps.db, GAME, 'round', {
      verdict: 'approved',
      notes: null,
      source: 'command',
      at: '2026-01-01T01:01:00Z',
    }),
  ).toBe(false);
  const message = vi.fn().mockResolvedValueOnce({ warning: 'unconfirmed' }).mockResolvedValue({});
  const issues = {
    held: vi.fn(),
    legacyStarted: vi.fn(),
    integrated: vi.fn(),
    setFidelity: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
  };
  let clock = Date.parse('2026-01-01T01:00:04.999Z');
  const sync = createReviewSync({
    db: deps.db,
    issues,
    clientForGame: async () => ({ message }) as unknown as AiurClient,
    sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
    log: () => {},
    now: () => clock,
  });
  await sync();
  expect(message).not.toHaveBeenCalled();
  clock += 1;
  await sync();
  expect(deps.db.select().from(schema.reviewDismissals).get()?.deliveredAt).toBeNull();
  await sync();
  await sync();
  expect(message).toHaveBeenCalledTimes(2);
  expect(message).toHaveBeenLastCalledWith(
    '42',
    expect.stringContaining('Verdict: dismissed'),
    'review-dismissed:round:42',
    expect.any(AbortSignal),
  );
  expect(deps.db.select().from(schema.reviewDismissals).get()?.deliveredAt).toBeTruthy();
});

it('records a dismissal, removes it from the feed, and exposes its delivery status', async () => {
  const { deps, app } = world();
  deps.config.instanceOwnerId = ids.user;
  app.route('/api/v1', roundRoutes);
  postRound(deps.db, {
    id: 'dismiss-me',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  });
  const base = `http://example.test/api/v1/games/${ids.game}/review-rounds`;
  const response = await app.request(`${base}/dismiss-me/dismiss`, { method: 'POST', headers: asUser(ids.user) });
  expect(response.status).toBe(200);
  expect(await (await app.request(base, { headers: asUser(ids.user) })).json()).toMatchObject({ rounds: [] });
  expect(await (await app.request(`${base}/dismiss-me/status`, { headers: asUser(ids.user) })).json()).toMatchObject({
    status: 'pending',
  });
  expect(await (await app.request(`${base}?historyTicket=12`, { headers: asUser(ids.user) })).json()).toMatchObject({
    rounds: [{ id: 'dismiss-me', verdict: 'dismissed' }],
  });
  expect(
    (await app.request(`${base}/dismiss-me/dismiss`, { method: 'DELETE', headers: asUser(ids.user) })).status,
  ).toBe(200);
  expect(await (await app.request(base, { headers: asUser(ids.user) })).json()).toMatchObject({
    rounds: [{ id: 'dismiss-me' }],
  });
  expect((await app.request(`${base}/dismiss-me/dismiss`, { method: 'POST', headers: asUser(ids.user) })).status).toBe(
    200,
  );
  deps.db
    .update(schema.reviewDismissals)
    .set({ dismissedAt: '2026-01-01T00:00:00Z' })
    .where(eq(schema.reviewDismissals.roundId, 'dismiss-me'))
    .run();
  expect(
    (await app.request(`${base}/dismiss-me/dismiss`, { method: 'DELETE', headers: asUser(ids.user) })).status,
  ).toBe(409);
});
