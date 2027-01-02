import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { STILL_WAITS_MS, type PlayCheck } from '../src/review-rounds/nobody-plays.js';
import { createPromotions } from '../src/review-rounds/promotion.js';
import {
  addPromotion,
  enqueuePromotion,
  promotionStatus,
  readPromotion,
  waitsToGoLive,
} from '../src/review-rounds/promotion-store.js';
import { approvedRound, fakeGitHub, fakeGm, gameId, now, seedRelease, setup, sha } from './creator-promotion-world.js';

// An approved edit of a listed game goes out only while nobody plays it (#5324).

it('waits while somebody plays or nobody can say, and publishes once nobody plays (#5324)', async () => {
  const { deps } = setup();
  seedRelease(deps, 'build_1', true);
  const { github } = fakeGitHub();
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  const plays = vi.fn<PlayCheck>(async () => 'somebody');
  const log = vi.fn<typeof deps.log>();
  deps.log = log;
  const said = () => log.mock.calls.filter(([line]) => line.event === 'promotion_still_waits').length;
  let clock = Date.parse(now);
  const run = createPromotions(deps, { github, gm, plays, now: () => clock });
  const later = async (ms: number) => ((clock += ms), await run());
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 3; pass++) await later(61_000);
  const waiting = () => promotionStatus(readPromotion(deps.db, gameId, '12'));
  expect(waiting()).toEqual({ step: 'publishing', waitsFor: 'somebody' });

  plays.mockRejectedValue(new Error('no answer'));
  await later(61_000);
  expect(waiting()).toEqual({ step: 'publishing', waitsFor: 'unknown' });
  expect(said()).toBe(0);
  for (let pass = 0; pass < 2; pass++) await later(STILL_WAITS_MS);
  expect(said()).toBe(1);
  expect(gm).not.toHaveBeenCalled();

  plays.mockResolvedValue('nobody');
  await later(61_000);
  expect(waiting()).toEqual({ step: 'promoting', version: '1.1.0' });
});

it('does not ask who plays a game that only its maker can open', async () => {
  const { deps } = setup();
  seedRelease(deps, 'build_1', true);
  deps.db.update(schema.games).set({ visibility: 'private' }).run();
  const plays = vi.fn<PlayCheck>();
  const io = { github: fakeGitHub().github, gm: fakeGm({ code: 0, buildId: 'build_1' }), plays };
  const run = createPromotions(deps, { ...io, now: () => Date.parse(now) });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'live' });
  expect(plays).not.toHaveBeenCalled();
});

it('asks again after the build, before production gets the version', async () => {
  const { deps } = setup();
  Object.assign(deps.config, { identitySource: 'prod', prodApiUrl: 'https://prod.test', promotionToken: 'x' });
  deps.db.update(schema.games).set({ releaseState: 'released' }).run();
  seedRelease(deps, 'build_1', true);
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  const plays = vi.fn<PlayCheck>().mockResolvedValueOnce('nobody').mockResolvedValueOnce('somebody');
  let clock = Date.parse(now);
  const run = createPromotions(deps, { github: fakeGitHub().github, gm, plays, now: () => clock });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(promotionStatus(readPromotion(deps.db, gameId, '12'))).toMatchObject({
    step: 'promoting',
    waitsFor: 'somebody',
  });
  // The studio's own loop holds the version just as long.
  deps.db
    .update(schema.builds)
    .set({ gitSha: 'c'.repeat(40) })
    .run();
  expect(waitsToGoLive(deps.db, gameId, 'build_1')).toBe(true);
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['publish']);

  gm.mockImplementation(async () => {
    expect(waitsToGoLive(deps.db, gameId, 'build_1')).toBe(false);
    return { code: 0, stdout: '{}' };
  });
  plays.mockResolvedValue('nobody');
  clock += 61_000;
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'live' });
});

it('publishes waiting edits of one game in the order they were merged', async () => {
  const { deps } = setup();
  const gm = fakeGm({ code: 75, buildId: '' });
  const plays = vi.fn<PlayCheck>(async () => 'nobody');
  const row = { gameId, roundId: 'r', sha, step: 'publishing' as const, createdAt: now, stepAt: now };
  addPromotion(deps.db, { ...row, ticket: '12', mergeSha: 'later', mergedAt: '2026-12-20T05:04:00.000Z' });
  addPromotion(deps.db, { ...row, ticket: '13', mergeSha: 'earlier', mergedAt: '2026-12-20T05:03:00.000Z' });
  await createPromotions(deps, { github: fakeGitHub().github, gm, plays, now: () => Date.parse(now) })();
  expect(gm.mock.calls.map(([args]) => args[3])).toEqual(['earlier']);
});
