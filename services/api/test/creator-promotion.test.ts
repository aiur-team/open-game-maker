import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { createPromotions, type GitHubRequest, type GmRun } from '../src/review-rounds/promotion.js';
import { enqueuePromotion, readPromotion } from '../src/review-rounds/promotion-store.js';
import {
  approvedRound,
  fakeGitHub,
  fakeGm,
  gameId,
  nobody,
  now,
  owner,
  seedRelease,
  setup,
} from './creator-promotion-world.js';
import { asUser, installUsers, makeApp } from './helpers.js';

// A thumbs-up on a creator-edit round runs merge, CDN publish and prod promotion (#3326), with fakes for all three.

it('promotes an approved creator edit through merge, CDN publish and prod, and the card shows Live', async () => {
  const { deps, events } = setup();
  const round = approvedRound(deps, '12');
  seedRelease(deps, 'build_1', true);
  const { github, ready } = fakeGitHub();
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  expect(enqueuePromotion(deps.db, round, now)).toBe(true);
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => Date.parse(now) });

  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'merging', pr: 112 });
  expect(ready.has('PR_12')).toBe(true);
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'publishing', mergeSha: 'c'.repeat(40) });
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'promoting', version: '1.1.0' });
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'live' });

  expect(gm.mock.calls.map(([args]) => args)).toEqual([
    ['publish', 'demo', '--sha', 'c'.repeat(40), '--json'],
    ['promote', 'demo', '--ticket', '12', '--json'],
  ]);
  expect(events.map(({ stage, ref }) => [stage, ref])).toEqual([
    ['merged', 'c'.repeat(40)],
    ['cdn_verified', '1.1.0'],
  ]);

  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const status = await app.request(`/api/v1/games/${gameId}/review-rounds/${round.id}/promotion`, {
    headers: asUser(owner),
  });
  expect(await status.json()).toMatchObject({ promotion: { step: 'live', version: '1.1.0' } });
});

it('keeps the previous version live and files one repair ticket when the publish fails, then updates it', async () => {
  const { deps } = setup();
  const { github, issues, comments } = fakeGitHub();
  const gm = fakeGm({ code: 1, buildId: 'build_1' });
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => Date.parse(now) });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 4; pass++) await run();

  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({
    step: 'failed',
    failedStep: 'publishing',
    error: 'publish_failed',
    repairTicket: 901,
  });
  // `gm promote` never ran, so prod still serves the version it served before.
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['publish']);
  expect(issues).toHaveLength(1);
  expect(issues[0]!.body).toContain('#12');

  enqueuePromotion(deps.db, approvedRound(deps, '13'), now);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(readPromotion(deps.db, gameId, '13')).toMatchObject({ step: 'failed', repairTicket: 901 });
  expect(issues).toHaveLength(1);
  expect(comments).toHaveLength(1);
  expect(comments[0]).toContain('#13');
});

it('refuses a release the CDN did not verify', async () => {
  const { deps } = setup();
  seedRelease(deps, 'build_1', false);
  const { github } = fakeGitHub();
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => Date.parse(now) });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'failed', error: 'cdn_not_verified' });
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['publish']);
});

it('starts one promotion for a double approve', async () => {
  const { deps } = setup();
  const round = approvedRound(deps, '12');
  seedRelease(deps, 'build_1', true);
  const { github } = fakeGitHub();
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  expect(enqueuePromotion(deps.db, round, now)).toBe(true);
  expect(enqueuePromotion(deps.db, round, '2026-12-20T05:01:00.000Z')).toBe(false);
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => Date.parse(now) });
  await Promise.all([run(), run()]);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(enqueuePromotion(deps.db, round, now)).toBe(false);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'live', createdAt: now });
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['publish', 'promote']);
  expect(github.mock.calls.filter(([, path]) => path === '/graphql')).toHaveLength(1);
});

it('queues nothing for a round that is not an approved creator edit', async () => {
  const { deps } = setup();
  const round = approvedRound(deps, '12');
  expect(enqueuePromotion(deps.db, { ...round, verdict: 'needs_work' }, now)).toBe(false);
  expect(enqueuePromotion(deps.db, { ...round, track: 'art' }, now)).toBe(false);
  expect(readPromotion(deps.db, gameId, '12')).toBeUndefined();
});

it('retries a failing gm promote, since prod may have flipped, and fails it only after the retry window', async () => {
  const { deps } = setup();
  seedRelease(deps, 'build_1', true);
  const { github, issues } = fakeGitHub();
  const gm = vi.fn<GmRun>(async (args) =>
    args[0] === 'publish'
      ? { code: 0, stdout: `${JSON.stringify({ state: 'done', buildId: 'build_1' })}\n` }
      : { code: 1, stdout: '' },
  );
  let clock = Date.parse(now);
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => clock });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 5; pass++) await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'promoting' });
  expect(issues).toHaveLength(0);
  clock += 21 * 60_000;
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'failed', failedStep: 'promoting' });
  expect(issues[0]!.body).toContain('prod may or may not serve it');
});

it('promotes a release already published from the merge commit without publishing again', async () => {
  const { deps } = setup();
  seedRelease(deps, 'build_1', true);
  deps.db
    .update(schema.builds)
    .set({ gitSha: 'c'.repeat(40) })
    .run();
  const { github } = fakeGitHub();
  const gm = fakeGm({ code: 1, buildId: 'none' });
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => Date.parse(now) });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'live', version: '1.1.0' });
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['promote']);
});

it('fails a promotion stuck on a GitHub error after an hour and files the repair ticket', async () => {
  const { deps } = setup();
  const { github: base, issues } = fakeGitHub();
  const github = vi.fn<GitHubRequest>(async (method, path, body) => {
    if (path === '/graphql') throw new Error('github_review_http_403');
    return base(method, path, body);
  });
  let clock = Date.parse(now);
  const run = createPromotions(deps, {
    plays: nobody,
    github,
    gm: fakeGm({ code: 0, buildId: 'x' }),
    now: () => clock,
  });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'queued' });
  clock += 61 * 60_000;
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({
    step: 'failed',
    error: 'stuck: github_review_http_403',
    repairTicket: 901,
  });
  expect(issues).toHaveLength(1);
});

it.each([
  ['stopped', { terminalState: 'cancelled' }],
  ['is stopping just now', { cancelRequestedAt: now }],
] as const)('files no repair ticket for a request its creator %s (#3682)', async (_when, stop) => {
  const { deps } = setup();
  const { github: base, issues } = fakeGitHub();
  const github = vi.fn<GitHubRequest>(async (method, path, body) => {
    const answer = await base(method, path, body);
    return /\/pulls\/\d+$/u.test(path) ? { ...(answer as object), state: 'closed', merged_at: null } : answer;
  });
  const plan = JSON.stringify({ title: 'Jump', summary: '', scope: { included: [], excluded: [] }, tickets: [] });
  const job = { id: 'j_1', gameId, branchId: 'main', creatorId: owner, kind: 'feature', complexity: 1, plan } as const;
  const rest = { state: 'cancelled', start: 'now', slot: 'edit', createdAt: now, updatedAt: now } as const;
  deps.db
    .insert(schema.jobs)
    .values({ ...job, ...rest, reservation: '{}', hardCapMicroUsd: 1 })
    .run();
  const ticket = { jobId: 'j_1', key: 't0', issueNumber: 12, repo: 'example/games', sig: 's' };
  deps.db
    .insert(schema.jobTickets)
    .values({ ...ticket, ...stop })
    .run();
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  const run = createPromotions(deps, {
    plays: nobody,
    github,
    gm: fakeGm({ code: 0, buildId: 'x' }),
    now: () => Date.parse(now),
  });
  for (let pass = 0; pass < 3; pass++) await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'failed', error: 'stopped' });
  expect(issues).toEqual([]);
});

it('queues recent approvals by itself, never ones from before the window', async () => {
  const { deps } = setup();
  approvedRound(deps, '12');
  const github = vi.fn<GitHubRequest>(async () => []);
  await createPromotions(deps, {
    plays: nobody,
    github,
    gm: vi.fn<GmRun>(),
    now: () => Date.parse(now) + 3 * 60 * 60_000,
  })();
  expect(readPromotion(deps.db, gameId, '12')).toBeUndefined();
  await createPromotions(deps, { plays: nobody, github, gm: vi.fn<GmRun>(), now: () => Date.parse(now) + 60_000 })();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'queued' });
});

it('merges an approved edit itself once its check is green, and waits while a hold is on it (#5211)', async () => {
  const { deps } = setup();
  const state: { labels?: string[]; required?: string | null } = { required: null };
  const { github, merged } = fakeGitHub(state);
  let clock = Date.parse(now);
  const run = createPromotions(deps, {
    plays: nobody,
    github,
    gm: fakeGm({ code: 1, buildId: 'x' }),
    now: () => clock,
  });
  const later = async (ms = 61_000) => {
    clock += ms;
    await run();
  };
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 3; pass++) await later();
  state.required = 'failure';
  await later();
  state.required = 'success';
  state.labels = ['hold:release'];
  await later(3 * 60 * 60_000); // Longer than a merge may take: a hold is not a failure.
  expect(merged.size).toBe(0);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'merging' });
  state.labels = ['agent:rework'];
  await later();
  expect(merged.size).toBe(0);
  state.labels = [];
  await later();
  expect([...merged]).toEqual(['112']);
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'publishing' });
});

it("looks again when the host ran another publish of the game meanwhile, and reads a standalone game's ticket in the instance repository", async () => {
  const { deps } = setup();
  deps.db.update(schema.games).set({ githubPath: '', githubRepo: 'demo' }).run();
  const { github } = fakeGitHub();
  const gm = fakeGm({ code: 75, buildId: 'x' });
  let clock = Date.parse(now);
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => clock });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'publishing' });
  expect(gm).toHaveBeenCalledTimes(1);
  clock += 5 * 60_000;
  await run();
  expect(gm).toHaveBeenCalledTimes(2);
  const { owner: home, name } = deps.config.instanceRepo;
  expect(github.mock.calls.some(([, path]) => path === `/repos/${home}/${name}/issues/12`)).toBe(true);
});
