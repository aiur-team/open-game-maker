import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import type { GameRow } from '../src/games/games.js';
import { playCheck, STILL_WAITS_MS, type PlayCheck } from '../src/review-rounds/nobody-plays.js';
import { createPromotions, type GitHubRequest, type GmRun } from '../src/review-rounds/promotion.js';
import {
  addPromotion,
  enqueuePromotion,
  promotionStatus,
  readPromotion,
  writePromotion,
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

it.each(['this edit', 'a newer one'])('waits with its promotion while production may not have %s', async (held) => {
  const { deps } = setup();
  Object.assign(deps.config, { identitySource: 'prod', prodApiUrl: 'https://prod.test', promotionToken: 'x' });
  seedRelease(deps, 'build_1', true);
  deps.db.update(schema.games).set({ releaseState: 'released', publishedReleaseId: 'rel_build_1' }).run();
  const row = { gameId, roundId: 'r', sha, step: 'promoting' as const, createdAt: now, stepAt: now };
  const live = { ...row, ticket: held === 'this edit' ? '12' : '13', mergeSha: 'm'.repeat(40) };
  if (held !== 'this edit') addPromotion(deps.db, { ...row, ticket: '12', mergeSha: 'older' });
  addPromotion(deps.db, { ...live, waitsFor: 'somebody', waitsSince: now });
  const gm = fakeGm({ code: 0, buildId: '' });
  let clock = Date.parse(now) + 60 * 60_000;
  const run = createPromotions(deps, { github: fakeGitHub().github, gm, now: () => clock });
  await run();
  const shown = () => promotionStatus(readPromotion(deps.db, gameId, '12'));
  expect(shown()).toEqual({ step: 'promoting', waitsFor: 'somebody' });
  expect(gm).not.toHaveBeenCalled();

  writePromotion(deps.db, live);
  clock += 61_000;
  await run();
  expect(shown()).toMatchObject({ step: 'live' });
});

it('goes on waiting, and files no repair, when somebody plays just as production is to get the version', async () => {
  const { deps } = setup();
  Object.assign(deps.config, { identitySource: 'prod', prodApiUrl: 'https://prod.test', promotionToken: 'x' });
  seedRelease(deps, 'build_1', true);
  deps.db.update(schema.games).set({ releaseState: 'released', publishedReleaseId: 'rel_build_1' }).run();
  const row = { gameId, ticket: '12', roundId: 'r', sha, createdAt: now, stepAt: now, mergeSha: 'm'.repeat(40) };
  addPromotion(deps.db, { ...row, step: 'promoting' });
  const gm = vi.fn<GmRun>(async () => {
    writePromotion(deps.db, { ...row, step: 'promoting', waitsFor: 'somebody', waitsSince: now });
    return { code: 1, stdout: '' };
  });
  const clock = Date.parse(now) + 60 * 60_000;
  await createPromotions(deps, { github: fakeGitHub().github, gm, now: () => clock })();
  expect(gm).toHaveBeenCalledOnce();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'promoting', waitsFor: 'somebody' });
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

it('says of an edit behind a waiting one that it waits too, however long that takes', async () => {
  const { deps } = setup();
  const row = { gameId, roundId: 'r', sha, step: 'publishing' as const, createdAt: now, stepAt: now };
  addPromotion(deps.db, { ...row, ticket: '12', mergeSha: 'first', mergedAt: '2026-12-20T05:03:00.000Z' });
  addPromotion(deps.db, { ...row, ticket: '13', mergeSha: 'second', mergedAt: '2026-12-20T05:04:00.000Z' });
  const io = { github: fakeGitHub().github, gm: fakeGm({ code: 75, buildId: '' }) };
  const clock = Date.parse(now) + 3 * 60 * 60_000;
  await createPromotions(deps, { ...io, plays: async () => 'somebody', now: () => clock })();
  const second = readPromotion(deps.db, gameId, '13')!;
  expect(promotionStatus(second)).toEqual({ step: 'publishing', waitsFor: 'somebody' });
  expect(second.stepAt).toBe(new Date(clock).toISOString());
});

it('ends a program that hangs together with what it started, and reads none of its output', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'who-plays-'));
  const program = (text: string) => {
    const path = join(folder, String(text.length));
    writeFileSync(path, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    return path;
  };
  const game = { id: 'g', slug: 'g' } as GameRow;
  const pidFile = join(folder, 'pid');
  expect(await playCheck(program(`sleep 30 & echo $! > ${pidFile}; wait`), 1_000)(game)).toBe('unknown');
  const pid = Number(readFileSync(pidFile, 'utf8'));
  // Gone, or a dead entry that nobody has collected yet.
  await vi.waitFor(() => {
    const state = existsSync(`/proc/${pid}/stat`) ? readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]![0] : 'Z';
    expect(state).toBe('Z');
  });
  expect(await playCheck(program('head -c 3000000 /dev/zero; exit 75'), 20_000)(game)).toBe('somebody');
  expect(await playCheck(join(folder, 'missing'))(game)).toBe('unknown');
});

it('does not publish an edit that waited over a newer version that holds it', async () => {
  const { deps } = setup();
  seedRelease(deps, 'build_1', true);
  const fake = fakeGitHub();
  const live = { releaseState: 'released' as const, publishedReleaseId: 'rel_build_1' };
  deps.db
    .update(schema.builds)
    .set({ gitSha: 'b'.repeat(40) })
    .run();
  const row = { gameId, ticket: '12', roundId: 'r', sha, createdAt: now, stepAt: now, mergeSha: 'a'.repeat(40) };
  addPromotion(deps.db, { ...row, step: 'publishing', mergedAt: now });
  let plays: 'somebody' | 'nobody' = 'somebody';
  let clock = Date.parse(now);
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  const github: GitHubRequest = async (method, path, body) =>
    path.includes(`/compare/${row.mergeSha}...`) ? { status: 'ahead' } : fake.github(method, path, body);
  const run = createPromotions(deps, { github, gm, plays: async () => plays, now: () => clock });
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'publishing', waitsFor: 'somebody' });
  /* Somebody releases the edit merged after it by hand, and then the players leave. */
  deps.db.update(schema.games).set(live).run();
  plays = 'nobody';
  for (let pass = 0; pass < 2; pass++) {
    clock += 61_000;
    await run();
  }
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'live', version: '1.1.0' });
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['promote']);
});
