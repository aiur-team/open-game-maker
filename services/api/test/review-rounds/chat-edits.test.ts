import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { createPromotions, type GitHubRequest } from '../../src/review-rounds/promotion.js';
import { promotionStatus, readPromotion } from '../../src/review-rounds/promotion-store.js';
import { postRound } from '../../src/review-rounds/store.js';
import { fakeGitHub, fakeGm, gameId, nobody, now, owner, seedRelease, setup, sha } from '../creator-promotion-world.js';
import { asUser, installUsers, makeApp } from '../helpers.js';

// A change from the editor's chat goes live with the thumbs up on the last step of its review track (#4981).

type World = ReturnType<typeof setup>;
const editor = 'u_33260000-0000-4000-8000-000000000009';

function chatJob({ deps }: World, key = 'chat:turn-1', repo = 'example/games') {
  const plan = JSON.stringify({ title: 'Wider road', summary: '', acceptance: [], tickets: [], questions: [] });
  deps.db
    .insert(schema.jobs)
    .values({
      ...{ id: 'j_1', gameId, branchId: 'main', creatorId: owner, kind: 'feature', complexity: 2, state: 'running' },
      ...{ start: 'now', slot: 'edit', plan, reservation: '{}', hardCapMicroUsd: 0, idempotencyKey: key },
      ...{ createdAt: now, updatedAt: now },
    })
    .run();
  deps.db.insert(schema.jobTickets).values({ jobId: 'j_1', key: 't1', issueNumber: 12, repo, sig: 's' }).run();
}

function round({ deps }: World, phase: string, number = 1, verdict: 'approved' | 'needs_work' | null = 'approved') {
  const id = `round-${phase}-${number}`;
  postRound(deps.db, {
    ...{ id, gameId, track: 'road', phase, category: 'art', round: number, ticket: '12', sha },
    ...{
      media: JSON.stringify([{ kind: 'still', ref: 'x' }]),
      postedAt: new Date(Date.parse(now) + number).toISOString(),
    },
    ...(verdict && { verdict, verdictAt: now, verdictSource: 'command', reReview: verdict === 'needs_work' }),
  });
  return id;
}

/** GitHub with the track file of the approved commit; null when that commit has none. */
function github(phases: string[] | null = ['mock', 'build'], folder = 'games/demo/') {
  const fake = fakeGitHub();
  const track = phases && { id: 'road', category: 'art', phases: phases.map((id) => ({ id, template: 'x' })) };
  const request = vi.fn<GitHubRequest>(async (method, path, body) => {
    if (!path.includes('/contents/')) return fake.github(method, path, body);
    expect(path).toBe(`/repos/example/games/contents/${folder}review/tracks/road.json?ref=${sha}`);
    if (!track) throw new Error('github_review_http_404');
    return { content: Buffer.from(JSON.stringify(track)).toString('base64') };
  });
  return { ...fake, github: request };
}

const promotion = ({ deps }: World) => readPromotion(deps.db, gameId, '12');

it('sends a change live once its last step is approved, and nothing before that', async () => {
  const world = setup();
  chatJob(world);
  seedRelease(world.deps, 'build_1', true);
  const git = github();
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  const run = createPromotions(world.deps, { plays: nobody, github: git.github, gm, now: () => Date.parse(now) });

  round(world, 'mock');
  for (let pass = 0; pass < 3; pass++) await run();
  expect(promotion(world)).toBeUndefined();
  /* Its track is read once, not at every pass. */
  expect(git.github).toHaveBeenCalledTimes(1);

  const id = round(world, 'build', 2);
  for (let pass = 0; pass < 4; pass++) await run();
  expect(promotion(world)).toMatchObject({ step: 'live', roundId: id, jobId: 'j_1', version: '1.1.0', pr: 112 });
  expect(promotionStatus(promotion(world))).toEqual({ step: 'live', version: '1.1.0', liveAt: now });
  expect(gm.mock.calls.map(([args]) => args[0])).toEqual(['publish', 'promote']);
});

it.each<[string, (world: World) => void, (string[] | null)?]>([
  ['it was not started in the chat', (world) => (chatJob(world, 'edit:other'), round(world, 'build'))],
  [
    'a newer round waits for an answer',
    (world) => (chatJob(world), round(world, 'build'), round(world, 'build', 2, null)),
  ],
  [
    'a newer round was sent back',
    (world) => (chatJob(world), round(world, 'build'), round(world, 'build', 2, 'needs_work')),
  ],
  [
    'its work was stopped',
    (world) => (
      chatJob(world),
      round(world, 'build'),
      world.deps.db.update(schema.jobs).set({ state: 'cancelled' }).run()
    ),
  ],
  [
    'another game or repository has that ticket',
    (world) => (chatJob(world, 'chat:1', 'example/other'), round(world, 'build')),
  ],
  ['the approved commit has no track', (world) => (chatJob(world), round(world, 'build')), null],
])('sends nothing when %s', async (_why, arrange, phases) => {
  const world = setup();
  arrange(world);
  const git = github(phases);
  const gm = fakeGm({ code: 0, buildId: 'build_1' });
  const run = createPromotions(world.deps, { plays: nobody, github: git.github, gm, now: () => Date.parse(now) });
  for (let pass = 0; pass < 3; pass++) await run();
  expect(promotion(world)).toBeUndefined();
  expect(gm).not.toHaveBeenCalled();
});

it('finds the ticket of a game with a repository of its own in the instance’s', async () => {
  const world = setup();
  const { deps } = world;
  deps.config.instanceRepo = { owner: 'example', name: 'instance' };
  deps.db.update(schema.games).set({ githubPath: '' }).run();
  chatJob(world, 'chat:1', 'example/instance');
  round(world, 'build');
  const git = github(['build'], '');
  const gm = fakeGm({ code: 1, buildId: '' });
  const run = createPromotions(deps, { plays: nobody, github: git.github, gm, now: () => Date.parse(now) });
  for (let pass = 0; pass < 3; pass++) await run();
  expect(promotion(world)).toMatchObject({ step: 'failed', error: 'publish_failed', repairTicket: 901 });
  /* The repair ticket is where the game's tickets are, and names the pull request with its repository. */
  const filed = git.github.mock.calls.filter(([method, path]) => method === 'POST' && path.endsWith('/issues'));
  expect(filed.map(([, path]) => path)).toEqual(['/repos/example/instance/issues']);
  expect(git.issues[0]!.body).toContain('PR: example/games#112');
});

it('ends an approved edit of a private game in the game its maker opens, which has no players', async () => {
  const world = setup();
  world.deps.db.update(schema.games).set({ visibility: 'private' }).run();
  chatJob(world);
  round(world, 'build');
  const gm = vi.fn(async () => ({
    code: 0,
    stdout: JSON.stringify({ state: 'done', buildId: 'b', publishResult: 'skipped' }),
  }));
  const run = createPromotions(world.deps, { github: github().github, gm, now: () => Date.parse(now) });
  for (let pass = 0; pass < 4; pass++) await run();
  expect(promotionStatus(promotion(world))).toEqual({ step: 'drafted' });
  expect(gm).toHaveBeenCalledTimes(1);
});

it('does not build again at once while the build waits for its release check', async () => {
  const world = setup();
  chatJob(world);
  round(world, 'build');
  let clock = Date.parse(now);
  const gm = fakeGm({ code: 75, buildId: 'build_1' });
  const run = createPromotions(world.deps, { plays: nobody, github: github().github, gm, now: () => clock });
  for (let pass = 0; pass < 8; pass++) await run();
  expect(gm).toHaveBeenCalledTimes(1);
  /* The check passed and made the release. */
  seedRelease(world.deps, 'build_1', true);
  world.deps.db
    .update(schema.builds)
    .set({ gitSha: 'c'.repeat(40) })
    .where(eq(schema.builds.id, 'build_1'))
    .run();
  clock += 15_000;
  await run();
  expect(promotion(world)).toMatchObject({ step: 'promoting', version: '1.1.0' });
  expect(gm).toHaveBeenCalledTimes(1);
});

it('lets only someone who may release try again, and goes on where it stopped', async () => {
  const world = setup();
  const { deps } = world;
  chatJob(world);
  const id = round(world, 'build');
  const git = github();
  const gm = fakeGm({ code: 1, buildId: 'build_1' });
  const run = createPromotions(deps, { plays: nobody, github: git.github, gm, now: () => Date.parse(now) });
  for (let pass = 0; pass < 3; pass++) await run();
  expect(promotionStatus(promotion(world))).toEqual({
    ...{ step: 'failed', failedStep: 'publishing', reason: 'publish_failed', mayRetry: true },
  });

  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: editor, platformRole: 'none', capability: 'creator', email: 'editor@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const retry = (userId: string) =>
    app.request(`/api/v1/games/${gameId}/review-rounds/${id}/promotion/retry`, {
      method: 'POST',
      headers: asUser(userId),
    });
  expect((await retry(editor)).status).toBeGreaterThanOrEqual(403);
  expect(promotion(world)).toMatchObject({ step: 'failed' });
  const answer = await retry(owner);
  expect([answer.status, await answer.json()]).toEqual([200, { promotion: { step: 'publishing' } }]);
  expect((await retry(owner)).status).toBe(409);

  gm.mockImplementation(async (args) => ({
    code: 0,
    stdout: args[0] === 'publish' ? JSON.stringify({ state: 'done', buildId: 'build_1' }) : '{}',
  }));
  seedRelease(deps, 'build_1', true);
  for (let pass = 0; pass < 2; pass++) await run();
  expect(promotion(world)).toMatchObject({ step: 'live' });
  /* Merged once: the second try began with the publish. */
  expect(git.github.mock.calls.filter(([method]) => method === 'PUT')).toHaveLength(1);
});

it('starts over with a newer approval after one that could not go live', async () => {
  const world = setup();
  chatJob(world);
  round(world, 'build');
  const gm = fakeGm({ code: 1, buildId: '' });
  const run = createPromotions(world.deps, { plays: nobody, github: github().github, gm, now: () => Date.parse(now) });
  for (let pass = 0; pass < 4; pass++) await run();
  expect(promotion(world)).toMatchObject({ step: 'failed', repairTicket: 901 });
  const id = round(world, 'build', 2);
  await run();
  expect(promotion(world)).toMatchObject({ step: 'merging', roundId: id });
});
