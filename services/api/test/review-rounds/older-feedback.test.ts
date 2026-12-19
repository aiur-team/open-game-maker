import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import routes from '../../src/review-rounds/routes.js';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { deliverySourceMatches } from '../../src/review-rounds/delivery-source.js';
import { recordOlderFeedback } from '../../src/review-rounds/older-feedback.js';
import { getRound, postRound } from '../../src/review-rounds/store.js';
import { ids, world } from '../builds/fixtures.js';
import { asUser } from '../helpers.js';
import { configured } from '../commands/review-delivery-fixtures.js';

it('delivers feedback on an older round without advancing or hiding the newer round', async () => {
  const { deps, app } = world();
  configured(deps, ids.game);
  deps.config.instanceOwnerId = ids.user;
  app.route('/api/v1', routes);
  const base = {
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art' as const,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
  };
  postRound(deps.db, { ...base, id: 'old', round: 1, postedAt: '2026-01-01T00:00:00Z' });
  postRound(deps.db, { ...base, id: 'new', round: 2, postedAt: '2026-01-02T00:00:00Z' });
  const path = `http://example.test/api/v1/games/${ids.game}/review-rounds`;
  expect((await (await app.request(path, { headers: asUser(ids.user) })).json()).rounds).toHaveLength(2);
  const answer = await app.request(`${path}/old/answer`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ verdict: 'needs_work', note: 'Move the tree', reReview: false }),
  });
  expect(answer.status).toBe(200);
  expect(getRound(deps.db, ids.game, 'old')?.verdict).toBeNull();
  expect(getRound(deps.db, ids.game, 'new')?.verdict).toBeNull();
  expect(await (await app.request(path, { headers: asUser(ids.user) })).json()).toMatchObject({
    rounds: [{ id: 'new' }],
  });
  const message = vi.fn().mockResolvedValue({});
  const issues = {
    held: vi.fn(),
    legacyStarted: vi.fn(),
    integrated: vi.fn(),
    setFidelity: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
  };
  const sync = createReviewSync({
    db: deps.db,
    issues,
    clientForGame: async () => ({ message }) as unknown as AiurClient,
    sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
    log: () => {},
  });
  await sync();
  await sync();
  expect(message).toHaveBeenCalledOnce();
  expect(message).toHaveBeenCalledWith(
    '12',
    expect.stringContaining('Move the tree'),
    'older-review-feedback:old:12',
    expect.any(AbortSignal),
  );
  expect(issues.setFidelity).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.reviewAnswerGuards).all()).toHaveLength(0);
});

it('records an approval with changes as needs work on an older fidelity round', () => {
  const { deps } = world();
  const base = {
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art' as const,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
  };
  postRound(deps.db, { ...base, id: 'old', round: 1, postedAt: '2026-01-01T00:00:00Z' });
  postRound(deps.db, { ...base, id: 'new', round: 2, postedAt: '2026-01-02T00:00:00Z' });
  expect(recordOlderFeedback(deps.db, ids.game, 'old', { verdict: 'approved', note: 'Move the tree' })).toBe(true);
  expect(deps.db.select().from(schema.olderReviewFeedback).get()).toMatchObject({
    verdict: 'needs_work',
    notes: 'Move the tree',
  });
});
