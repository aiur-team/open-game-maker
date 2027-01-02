import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { ensureMainBranch } from '../src/design/store.js';
import type { TurnaroundStageEvent } from '../src/qa/edit-turnaround.js';
import { createPromotions, type GitHubRequest, type GmRun } from '../src/review-rounds/promotion.js';
import { STILL_WAITS_MS, type PlayCheck } from '../src/review-rounds/nobody-plays.js';
import {
  addPromotion,
  enqueuePromotion,
  promotionStatus,
  readPromotion,
  waitsToGoLive,
} from '../src/review-rounds/promotion-store.js';
import { postRound } from '../src/review-rounds/store.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

// A thumbs-up on a creator-edit round runs merge, CDN publish and prod promotion (#3326), with fakes for all three.

const owner = 'u_33260000-0000-4000-8000-000000000001';
const gameId = 'g_33260000-0000-4000-8000-000000000002';
const now = '2026-12-20T05:00:00.000Z';
const sha = 'a'.repeat(40);

const nobody = async () => 'nobody' as const;

function setup() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: owner,
      title: 'Demo',
      slug: 'demo',
      visibility: 'listed',
      repoVisibility: 'private',
      githubOwner: 'example',
      githubRepo: 'games',
      githubPath: 'games/demo',
      createdAt: now,
    })
    .run();
  const events: TurnaroundStageEvent[] = [];
  deps.events.on('turnaround.stage', (event) => events.push(event));
  return { deps, events };
}

function approvedRound(deps: ReturnType<typeof makeDeps>, ticket: string) {
  const id = `round-${ticket}`;
  postRound(deps.db, {
    id,
    gameId,
    track: `creator-edit-${ticket}`,
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket,
    sha,
    media: JSON.stringify([{ kind: 'build', ref: `live-${id}` }]),
    postedAt: now,
    verdict: 'approved',
    verdictAt: now,
    verdictSource: 'preview',
  });
  return deps.db
    .select()
    .from(schema.reviewRounds)
    .all()
    .find((row) => row.id === id)!;
}

function seedRelease(deps: ReturnType<typeof makeDeps>, buildId: string, verified: boolean) {
  const main = ensureMainBranch(deps.sqlite, gameId, { id: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV', now: new Date(now) });
  deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId,
      branchId: main.id,
      gitSha: 'm'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: `/artifacts/${buildId}`,
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: `snap_${buildId}`,
      gameId,
      branchId: main.id,
      buildId,
      headRev: 0,
      sha256: '1'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: `rel_${buildId}`,
      gameId,
      seq: 1,
      version: '1.1.0',
      buildId,
      snapshotId: `snap_${buildId}`,
      gitTag: `gm/${gameId}/v1.1.0`,
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: 'Wider road', items: [] }),
      publishedBy: owner,
      publishedAt: now,
    })
    .run();
  if (!verified) return;
  mkdirSync(join(deps.config.gamesRoot, gameId, buildId), { recursive: true });
  writeFileSync(join(deps.config.gamesRoot, gameId, buildId, '.ogm-cdn-manifest'), `${'d'.repeat(64)}.json\n`);
}

/** A game repository with one draft PR for each ticket, green and free of holds unless a test says otherwise. */
function fakeGitHub(state: { labels?: string[]; required?: string | null } = {}) {
  const ready = new Set<string>();
  const merged = new Set<string>();
  const issues: { title: string; body: string }[] = [];
  const comments: string[] = [];
  const github = vi.fn<GitHubRequest>(async (method, path, body) => {
    const pull = /\/pulls\?.*aiur%2F(\d+)/u.exec(path)?.[1];
    if (method === 'GET' && pull)
      return [{ number: Number(pull) + 100, state: 'open', draft: true, node_id: `PR_${pull}`, merged_at: null }];
    const merging = /\/pulls\/(\d+)\/merge$/u.exec(path)?.[1];
    if (method === 'PUT' && merging) {
      expect(body).toEqual({ sha, merge_method: 'merge' });
      merged.add(merging);
      return { merged: true };
    }
    const number = /\/pulls\/(\d+)$/u.exec(path)?.[1];
    if (method === 'GET' && number) {
      const isMerged = merged.has(number);
      return {
        number: Number(number),
        state: isMerged ? 'closed' : 'open',
        draft: !ready.has(`PR_${Number(number) - 100}`),
        node_id: `PR_${Number(number) - 100}`,
        head: { sha },
        base: { ref: 'main' },
        mergeable: true,
        labels: [],
        merged_at: isMerged ? '2026-12-20T05:02:00.000Z' : null,
        merge_commit_sha: isMerged ? 'c'.repeat(40) : null,
      };
    }
    if (method === 'GET' && path.includes('/files?')) return [{ filename: 'games/demo/src/game.ts' }];
    if (method === 'GET' && path.includes('/check-runs')) {
      const conclusion = state.required === undefined ? 'success' : state.required;
      return {
        check_runs: [
          { id: 1, name: 'required', status: conclusion ? 'completed' : 'in_progress', conclusion },
          { id: 2, name: 'ogm/boundary', status: 'completed', conclusion: 'success' },
        ],
      };
    }
    if (method === 'POST' && path === '/graphql') {
      ready.add((body as { variables: { id: string } }).variables.id);
      return { data: {} };
    }
    if (method === 'POST' && path.endsWith('/issues')) {
      issues.push(body as { title: string; body: string });
      return { number: 900 + issues.length };
    }
    if (method === 'GET' && /\/issues\/\d+$/u.test(path))
      return { state: 'open', labels: (state.labels ?? []).map((name) => ({ name })) };
    if (method === 'POST' && path.endsWith('/comments')) {
      comments.push((body as { body: string }).body);
      return {};
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  return { github, ready, merged, issues, comments };
}

function fakeGm(publish: { code: number; buildId: string }) {
  return vi.fn<GmRun>(async (args) =>
    args[0] === 'publish'
      ? { code: publish.code, stdout: `${JSON.stringify({ state: 'done', buildId: publish.buildId })}\n` }
      : { code: 0, stdout: '{}\n' },
  );
}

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
  const run = createPromotions(deps, { plays: nobody, github, gm, now: () => Date.parse(now) });
  enqueuePromotion(deps.db, approvedRound(deps, '12'), now);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ step: 'publishing' });
  expect(gm).toHaveBeenCalledTimes(2);
  const { owner: home, name } = deps.config.instanceRepo;
  expect(github.mock.calls.some(([, path]) => path === `/repos/${home}/${name}/issues/12`)).toBe(true);
});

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
