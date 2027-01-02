import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { markComplete } from '@ogm/games-host/layout';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { authorizedPreview } from '../../src/artifacts/authorized-preview.js';
import { assertReviewMayPost } from '../../src/previews/store.js';
import { bindRoundBuild, liveRoundOfBuild } from '../../src/review-rounds/round-build.js';
import { keepRoundQuestions, roundQuestions } from '../../src/review-rounds/round-questions.js';
import roundRoutes from '../../src/review-rounds/routes.js';
import { postRound } from '../../src/review-rounds/store.js';
import { asUser } from '../helpers.js';
import { ids, world } from '../builds/fixtures.js';
import { keepPreview } from '../previews/keep-preview.fixture.js';

const sha = 'e'.repeat(40);

/* #5213: a maker opened a new game's card after the worker had ended. */
it('plays the kept build of a live round once the worker is gone, and names no check without one', async () => {
  const { deps, app } = world();
  app.route('/api/v1', roundRoutes);
  deps.db.update(schema.games).set({ slug: 'demo' }).where(eq(schema.games.id, ids.game)).run();
  deps.reviewLiveVersion = async () => Promise.reject(new Error('live_preview_not_found'));
  deps.reviewPlayGate = () => ({ state: 'pass' });
  postRound(deps.db, {
    ...{ id: 'first', gameId: ids.game, track: 'game', phase: 'prototype', category: 'gameplay', round: 1 },
    ...{ ticket: '12', sha, question: 'Does it feel right?', postedAt: '2026-11-21T00:00:00.000Z' },
    media: JSON.stringify([{ kind: 'build', ref: 'live-first', scenario: 'yard' }]),
  });
  const read = async (query = '') => {
    const response = await app.request(`http://example.test/api/v1/games/${ids.game}/review-rounds${query}`, {
      headers: asUser(ids.user),
    });
    return ((await response.json()) as { rounds: unknown[] }).rounds[0];
  };
  expect(await read()).toMatchObject({ playUrl: null, sliceUrl: null, playUnchecked: false, playCheck: null });

  const buildId = keepPreview(deps, ids.game, '12', sha);
  deps.db.insert(schema.appMeta).values({ key: 'review:round-build:first', value: buildId }).run();
  expect(await read()).toMatchObject({
    playUrl: null,
    sliceUrl: `https://app.example.test/g/${ids.game}/review-play-test?build=${buildId}&preview=12&scenario=yard`,
  });

  // The iPhone check opens the card's build as QA, which may open only what an open card shows.
  const files = join(deps.config.gamesRoot, '.previews', ids.game, '.builds', buildId);
  mkdirSync(files, { recursive: true });
  await markComplete(files);
  const opens = () =>
    authorizedPreview(
      deps,
      { kind: 'user', userId: 'qa', platformRole: 'qa', capability: 'creator' },
      ids.game,
      '12',
      buildId,
    );
  expect(await opens()).toBe(true);
  deps.db
    .update(schema.reviewRounds)
    .set({ verdict: 'approved', verdictAt: '2026-11-22', verdictSource: 'command' })
    .where(eq(schema.reviewRounds.id, 'first'))
    .run();
  expect(await opens()).toBe(false);
  expect(await read('?historyTicket=12'), 'an answered round starts no check').toMatchObject({
    sliceUrl: null,
    playUnchecked: false,
  });

  // A second round on the same commit is the one the check now opens the build for.
  postRound(deps.db, {
    ...{ id: 'second', gameId: ids.game, track: 'game', phase: 'prototype', category: 'gameplay', round: 2 },
    ...{ ticket: '12', sha, question: 'And now?', media: '[]', postedAt: '2026-11-23T00:00:00.000Z' },
  });
  deps.db.insert(schema.appMeta).values({ key: 'review:round-build:second', value: buildId }).run();
  expect(await opens()).toBe(true);
});

it('refuses a live round without a preview build of its exact commit', async () => {
  const { deps } = world();
  deps.db.update(schema.games).set({ githubOwner: 'example', githubRepo: 'games' }).run();
  deps.registry.reviewHold = async () => false;
  const id = '00000000-0000-4000-8000-000000000002';
  const post = () =>
    assertReviewMayPost(deps, ids.game, {
      ...{ id, track: 'game', phase: 'prototype', category: 'gameplay', ticket: '12', sha },
      ...{ question: 'Does it feel right?', media: [{ kind: 'build', ref: `live-${id}` }] },
    });
  await expect(post()).rejects.toThrow('preview_not_found');
  keepPreview(deps, ids.game, '12', 'f'.repeat(40));
  await expect(post()).rejects.toThrow('preview_not_found');
  const dismissedBuild = keepPreview(deps, ids.game, '12', sha);
  const dismissal = { buildId: dismissedBuild, gameId: ids.game, ticket: '12', dismissedAt: '2026-11-21' };
  deps.db.insert(schema.previewDismissals).values(dismissal).run();
  await expect(post()).rejects.toThrow('preview_not_found');
  const buildId = keepPreview(deps, ids.game, '12', sha);
  await post();
  postRound(deps.db, {
    ...{ id, gameId: ids.game, track: 'game', phase: 'prototype', category: 'gameplay', round: 1, ticket: '12', sha },
    ...{ question: 'Does it feel right?', media: '[]', postedAt: '2026-11-21T00:00:00.000Z' },
  });
  expect(liveRoundOfBuild(deps.db, ids.game, '12', buildId)?.id).toBe(id);
});

it('lets a game with its OGM files in ogm/ post a live round, as gm preview cannot build it', async () => {
  const { deps } = world();
  const checkout = mkdtempSync(join(tmpdir(), 'round-overlay-'));
  mkdirSync(join(checkout, 'ogm'));
  writeFileSync(join(checkout, 'ogm/gm.manifest.json'), '{}');
  deps.db.update(schema.games).set({ slug: 'demo', githubOwner: 'example', githubRepo: 'games', githubPath: '' }).run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      ...{ slug: 'demo', repo: 'example/games', checkoutPath: checkout, unit: 'demo', envFile: '/tmp/demo.env' },
      ...{ port: 24680, status: 'running', createdAt: '2026-11-21T00:00:00.000Z' },
    })
    .run();
  const id = '00000000-0000-4000-8000-000000000003';
  await bindRoundBuild(deps, ids.game, {
    ...{ id, track: 'game', phase: 'prototype', category: 'gameplay', ticket: '12', sha },
    ...{ question: 'Does it feel right?', media: [{ kind: 'build', ref: `live-${id}` }] },
  });
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .map(({ key }) => key),
  ).not.toContain(`review:round-build:${id}`);
});

it('keeps the questions of the open decisions a round names, read at its commit', async () => {
  const { deps } = world();
  const checkout = mkdtempSync(join(tmpdir(), 'round-questions-'));
  const options = ['Snappy', 'Floaty'].map((label) => ({ label, media: `${label}.png` }));
  const shared = { area: 'Controls', why: 'First feel', options, recommendation: 'Snappy', sources: [], ticket: 12 };
  mkdirSync(join(checkout, 'games/demo/docs'), { recursive: true });
  writeFileSync(
    join(checkout, 'games/demo/docs/decisions.json'),
    JSON.stringify([
      { ...shared, id: 'jump-feel', question: 'How should a jump feel?', status: 'open' },
      {
        ...{ ...shared, id: 'walk-speed', question: 'How fast is a walk?' },
        ...{ status: 'answered', answer: 'Snappy', answered_at: '2026-01-01' },
      },
    ]),
  );
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', checkout, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
      encoding: 'utf8',
    }).trim();
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'decisions');
  const decisionIds = ['jump-feel', 'walk-speed', 'not-in-the-list'];
  const game = { id: ids.game, slug: 'demo', githubPath: 'games/demo' };
  await keepRoundQuestions(
    deps.db,
    game,
    { id: 'round', ticket: '12', sha: git('rev-parse', 'HEAD'), decisionIds },
    checkout,
  );
  expect(roundQuestions(deps.db, 'round')).toEqual([{ question: 'How should a jump feel?', recommendation: 'Snappy' }]);
});
