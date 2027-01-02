import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import type { GameRow } from '../src/games/games.js';
import { playCheck, STILL_WAITS_MS, type PlayCheck } from '../src/review-rounds/nobody-plays.js';
import { createPromotions, type GitHubRequest, type GmRun } from '../src/review-rounds/promotion.js';
import {
  addPromotion,
  approvedEdit,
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

/** An edit that waits, a game whose live version was built from another commit, and what GitHub says of the two. */
function beside(status: string | undefined | Error, step: 'publishing' | 'promoting' = 'publishing') {
  const { deps } = setup();
  seedRelease(deps, 'build_1', true);
  deps.db
    .update(schema.builds)
    .set({ gitSha: 'b'.repeat(40) })
    .run();
  const row = { gameId, ticket: '12', roundId: 'r', sha, createdAt: now, stepAt: now, mergeSha: 'a'.repeat(40) };
  /* The version went out a second after the merge. */
  addPromotion(deps.db, { ...row, step, mergedAt: new Date(Date.parse(now) - 1_000).toISOString() });
  const release = () => deps.db.update(schema.games).set({ publishedReleaseId: 'rel_build_1' }).run();
  const fake = fakeGitHub();
  const github: GitHubRequest = async (method, path, body) => {
    if (!path.includes(`/compare/${row.mergeSha}...`)) return fake.github(method, path, body);
    if (status instanceof Error) throw status;
    return { status };
  };
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  return { deps, gm, github, release, edit: () => readPromotion(deps.db, gameId, '12') };
}

it.each([
  ['ahead', { step: 'live', version: '1.1.0' }, ['promote']],
  ['diverged', { step: 'failed', error: 'live_version_unclear', repairTicket: 901 }, []],
  [new Error('github_review_http_404'), { step: 'failed', error: 'live_version_unclear' }, []],
])('publishes no edit that waited over a version released meanwhile: %s', async (status, ends, runs) => {
  const { deps, gm, github, release, edit } = beside(status);
  let clock = Date.parse(now);
  const plays = vi.fn<PlayCheck>(async () => 'somebody');
  const run = createPromotions(deps, { github, gm, plays, now: () => clock });
  await run();
  expect(edit()).toMatchObject({ step: 'publishing', waitsFor: 'somebody' });
  /* Somebody releases by hand while the program still looks who plays. */
  plays.mockImplementation(async () => (release(), 'nobody'));
  for (let pass = 0; pass < 2; pass++) {
    clock += 61_000;
    await run();
  }
  expect(edit()).toMatchObject(ends);
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(runs);
});

it('publishes an edit over an older build that only got a save since the merge', async () => {
  const { deps, gm, github, release, edit } = beside('diverged');
  const saved = deps.db.select().from(schema.releases).get()!;
  const at = (seconds: number) => new Date(Date.parse(now) + seconds * 1_000).toISOString();
  writePromotion(deps.db, { ...edit()!, mergedAt: at(1) });
  deps.db
    .insert(schema.releases)
    .values({ ...saved, id: 'rel_save', seq: saved.seq + 1, version: '1.1.1', gitTag: 'save', publishedAt: at(2) })
    .run();
  release();
  deps.db.update(schema.games).set({ publishedReleaseId: 'rel_save' }).run();
  await createPromotions(deps, { github, gm, plays: async () => 'nobody', now: () => Date.parse(now) })();
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['publish']);
  expect(edit()).toMatchObject({ step: 'promoting' });
});

it('goes on waiting for players while GitHub does not answer', async () => {
  const { deps, gm, github, release, edit } = beside(new Error('github_review_http_503'));
  release();
  writePromotion(deps.db, { ...edit()!, overBuild: 'from a publish that an API restart ended' });
  let clock = Date.parse(now);
  const run = createPromotions(deps, { github, gm, plays: async () => 'somebody', now: () => clock });
  for (let pass = 0; pass < 4; pass++) {
    clock += 40 * 60_000;
    await run();
  }
  expect(edit()).toMatchObject({ step: 'publishing', waitsFor: 'somebody' });
  expect(edit()).not.toHaveProperty('overBuild');
});

it('calls no edit live that the game went back from, so its build stays held (#5324)', async () => {
  const { deps, gm, github, release, edit } = beside('behind', 'promoting');
  release();
  const run = createPromotions(deps, { github, gm, now: () => Date.parse(now) });
  for (let pass = 0; pass < 2; pass++) await run();
  expect(edit()).toMatchObject({ step: 'failed', error: 'taken_back' });
  expect(edit()).not.toHaveProperty('repairTicket');
  const build = { id: 'build_2', gitSha: 'a'.repeat(40) };
  deps.db
    .insert(schema.builds)
    .values({ ...deps.db.select().from(schema.builds).get()!, ...build })
    .run();
  expect(approvedEdit(deps.db, gameId, 'build_2')).toBeDefined();
});

it.each([
  ['ahead', { step: 'live', version: '1.1.0' }, ['publish', 'promote']],
  ['behind', { step: 'publishing', retryAt: expect.any(String) }, ['publish', 'publish']],
])(
  'compares again when a version went out during its build, which is then not released: %s',
  async (is, ends, runs) => {
    const { deps, github, release, edit } = beside(is);
    const gm = vi.fn<GmRun>(async (args) => {
      if (args[0] !== 'publish') return { code: 0, stdout: '{}' };
      /* The release refuses the first build; the second one still waits for its check. */
      const isFirst = edit()!.overBuild === '';
      release();
      return { code: isFirst ? 1 : 75, stdout: '{}' };
    });
    const run = createPromotions(deps, { github, gm, plays: async () => 'nobody', now: () => Date.parse(now) });
    for (let pass = 0; pass < 3; pass++) await run();
    expect(edit()).toMatchObject(ends);
    expect(gm.mock.calls.map(([args]) => args[0])).toEqual(runs);
  },
);

it('compares again for a private game too, and takes no build of its own for another one', async () => {
  const { deps, github, release, edit } = beside('behind');
  deps.db.update(schema.games).set({ visibility: 'private' }).run();
  const skipped = { code: 0, stdout: JSON.stringify({ state: 'done', buildId: 'b', publishResult: 'skipped' }) };
  const gm = vi.fn<GmRun>(async () => (release(), skipped));
  const run = createPromotions(deps, { github, gm, now: () => Date.parse(now) });
  await run();
  expect(edit()).toMatchObject({ step: 'publishing' });
  await run();
  expect(edit()).toMatchObject({ step: 'drafted' });

  /* The edit's own build went live, and its files cannot be verified. */
  const own = beside('behind');
  rmSync(join(own.deps.config.gamesRoot, gameId, 'build_1', '.ogm-cdn-manifest'));
  own.deps.db
    .update(schema.builds)
    .set({ gitSha: 'a'.repeat(40) })
    .run();
  const published = { code: 0, stdout: JSON.stringify({ state: 'done', buildId: 'build_1' }) };
  const io = { github: own.github, gm: async () => (own.release(), published), plays: async () => 'nobody' as const };
  await createPromotions(own.deps, { ...io, now: () => Date.parse(now) })();
  expect(own.edit()).toMatchObject({ step: 'failed', error: 'cdn_not_verified' });
});
