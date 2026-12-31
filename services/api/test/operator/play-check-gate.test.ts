import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { FsBaseDocSource } from '../../src/design/base-doc.js';
import operatorRoutes, { prefix as operatorPrefix } from '../../src/operator/routes.js';
import { releaseRuntimeFor, setReleaseRuntime } from '../../src/releases/routes.js';
import { builtFiles, ids, SHA, world } from '../builds/fixtures.js';
import { INTERNAL_TOKEN } from '../helpers.js';

const archiveOf = (dir: string) => execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);
const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };

async function published({ gameReleaseCheck = false, listed = false } = {}) {
  const fixture = world();
  const { deps, app } = fixture;
  if (gameReleaseCheck) {
    deps.config.artifactReleaseGate = true;
    deps.config.gameReleaseCheck = true;
  }
  if (listed) {
    deps.db.update(schema.games).set({ visibility: 'listed' }).run();
    setReleaseRuntime(deps, { ...releaseRuntimeFor(deps), source: new FsBaseDocSource(deps.config.gamesRoot) });
  }
  app.route(operatorPrefix, operatorRoutes);
  const body = archiveOf(builtFiles());
  const record = await app.request(`${operatorPrefix}/games/castle-game/publish-checks`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      gitSha: SHA,
      artifactSha256: createHash('sha256').update(body).digest('hex'),
      surface: 'game',
      sizes: [],
      checks: [
        { name: 'pnpm run build', result: 'passed' },
        { name: 'pnpm run test', result: 'passed' },
      ],
    }),
  });
  const { id } = (await record.json()) as { id: string };
  const build = await app.request(`${operatorPrefix}/games/castle-game/builds`, {
    method: 'POST',
    headers: { ...headers, 'x-gm-sha': SHA, 'x-gm-check-id': id, 'content-type': 'application/gzip' },
    body,
  });
  const { buildId, publishResult } = (await build.json()) as { buildId: string; publishResult: string };
  return { ...fixture, buildId, publishResult };
}

const portrait = { profile: 'phone', width: 390, height: 844, deviceScaleFactor: 1, browser: 'webkit' };
const landscape = { ...portrait, profile: 'phone-landscape', width: 844, height: 390 };
const touch = { isMobile: true, hasTouch: true };

function playCheck(buildId: string, verdict: 'pass' | 'fail' | 'inconclusive-host', portraitVerdict = verdict) {
  return {
    verdict,
    build: { gameId: ids.game, buildId, corePin: '0.42.0' },
    checks: [
      {
        verdict: portraitVerdict,
        device: { ...portrait, ...touch },
        path: ['open the game', 'tap Play', 'tap Endless', 'stick right'],
        ...(portraitVerdict === 'fail'
          ? { game: { step: 'tap Endless', reason: 'could not tap "Endless"', stills: ['play.png'] } }
          : {}),
        ...(portraitVerdict === 'inconclusive-host'
          ? {
              host: {
                reason: 'inconclusive: renderer starved (software compositing)',
                loadAverage: 14,
                cpus: 8,
                frameCount: 2,
                renderer: null,
              },
            }
          : {}),
      },
      { verdict, device: { ...landscape, ...touch }, path: ['open the game', 'tap Play', 'tap Endless'] },
    ],
  };
}

function submission(buildId: string) {
  return {
    id: 'd9428888-122b-4b0e-b1c8-9f7900000101',
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: 'publish',
    sha: SHA,
    media: [{ kind: 'build', ref: buildId }],
    question: 'Try the published build',
    works: ['Walk around'],
    limitations: [],
    decisionIds: [],
    clipStatus: 'unchecked',
  };
}

describe('game review rounds wait for a passing phone play (#2150)', () => {
  it.each([false, true])('recovers a deferred private review with a stored phone pass: %s', async (storedPass) => {
    const { app, deps, buildId, publishResult } = await published({ gameReleaseCheck: true });
    expect(publishResult).toBe('pending');
    const game = `${operatorPrefix}/games/castle-game`;
    const post = (path: string, body: unknown) =>
      app.request(`${game}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const held = await post('prototype-reviews', submission(buildId));
    expect(held.status).toBe(202);
    if (storedPass) {
      const playWhilePending = await post(`builds/${buildId}/play-checks`, playCheck(buildId, 'pass'));
      expect(await playWhilePending.json()).toMatchObject({
        review: { state: 'waiting', reason: 'release check pending' },
      });
    }
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(0);

    const { headRev } = deps.db.select().from(schema.branches).get()!;
    const release = await post(`builds/${buildId}/release-check`, { result: 'passed', designRev: headRev });
    expect(await release.json()).toMatchObject({ publishResult: 'skipped' });
    expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBeNull();
    const inventory = await app.request(`${operatorPrefix}/release-checks`, { headers });
    expect(await inventory.json()).toMatchObject({
      live: [],
      skipped: [{ buildId, reviewNeedsPlay: !storedPass, reviewNeedsPost: storedPass }],
    });
    if (storedPass) {
      const retry = await post(`builds/${buildId}/prototype-review/retry`, {});
      expect(retry.status).toBe(201);
      expect(await retry.json()).toMatchObject({ state: 'posted' });
    } else {
      const play = await post(`builds/${buildId}/play-checks`, playCheck(buildId, 'pass'));
      expect(await play.json()).toMatchObject({ review: { state: 'posted' } });
    }
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(1);
  });

  it('offers a live held review for replay until its phone result is recorded', async () => {
    const { app, deps, buildId, publishResult } = await published({ gameReleaseCheck: true, listed: true });
    expect(publishResult).toBe('pending');
    const game = `${operatorPrefix}/games/castle-game`;
    const post = (path: string, body: unknown) =>
      app.request(`${game}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const { headRev } = deps.db.select().from(schema.branches).get()!;
    const promoted = await post(`builds/${buildId}/release-check`, { result: 'passed', designRev: headRev });
    expect(await promoted.json()).toMatchObject({ publishResult: 'published' });
    const inventory = async () => (await app.request(`${operatorPrefix}/release-checks`, { headers })).json();
    expect(await inventory()).toMatchObject({ live: [{ buildId, reviewNeedsPlay: false }] });

    const held = await post('prototype-reviews', { ...submission(buildId), ticket: '1658', sourceTickets: ['1658'] });
    expect(held.status).toBe(202);
    expect(await inventory()).toMatchObject({ live: [{ buildId, reviewNeedsPlay: true }] });

    const recorded = await post(`builds/${buildId}/play-checks`, playCheck(buildId, 'pass'));
    expect(recorded.status).toBe(201); // This fixture cannot check the hold on the submission's source ticket.
    expect(await inventory()).toMatchObject({ live: [{ buildId, reviewNeedsPlay: false, reviewNeedsPost: true }] });

    deps.db.update(schema.games).set({ githubOwner: 'studio', githubRepo: 'castle-game' }).run();
    deps.registry.reviewHold = async () => false;
    const retried = await post(`builds/${buildId}/prototype-review/retry`, {});
    expect(retried.status).toBe(201);
    expect(await inventory()).toMatchObject({ live: [{ buildId, reviewNeedsPlay: false, reviewNeedsPost: false }] });
  });

  it('holds a round with no gameplay check and posts it, naming build, device and path, once a phone play passes', async () => {
    const { app, deps, buildId } = await published();
    const post = await app.request(`${operatorPrefix}/games/castle-game/prototype-reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(submission(buildId)),
    });
    expect(post.status).toBe(202);
    expect(await post.json()).toEqual({ state: 'waiting', reason: expect.stringContaining('no gameplay check yet') });
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(0);
    const status = await app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/prototype-review`, {
      headers,
    });
    expect(await status.json()).toEqual({ recorded: false, waiting: expect.stringContaining(buildId) });

    const record = (body: unknown) =>
      app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/play-checks`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    /* Neither a pass nor a failure: the host could not run it. */
    const inconclusive = await record(playCheck(buildId, 'inconclusive-host'));
    expect(inconclusive.status).toBe(202);
    expect(await inconclusive.json()).toEqual({ verdict: 'inconclusive-host', counted: false });
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(0);

    const passed = await record(playCheck(buildId, 'pass'));
    expect(passed.status).toBe(201);
    expect(await passed.json()).toMatchObject({ verdict: 'pass', counted: true, review: { state: 'posted' } });
    const rounds = deps.db.select().from(schema.reviewRounds).all();
    expect(rounds).toHaveLength(1);
    expect(JSON.parse(rounds[0]!.works)).toEqual([
      `Phone check passed: build ${buildId} (core 0.42.0), iPhone-size WebKit 390×844 touch, open the game › tap Play › tap Endless › stick right`,
      'Walk around',
    ]);
    expect(deps.db.select().from(schema.builds).get()).toMatchObject({ prototypeReviewState: 'posted' });
  });

  it('refuses to post a round whose latest play failed, even after a later inconclusive run', async () => {
    const { app, deps, buildId } = await published();
    const record = (body: unknown) =>
      app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/play-checks`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    await record(playCheck(buildId, 'pass'));
    await record(playCheck(buildId, 'fail'));
    await record(playCheck(buildId, 'inconclusive-host'));
    const post = await app.request(`${operatorPrefix}/games/castle-game/prototype-reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(submission(buildId)),
    });
    expect(post.status).toBe(202);
    expect(await post.json()).toEqual({
      state: 'waiting',
      reason: expect.stringContaining('failed its gameplay check at tap Endless'),
    });
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(0);
  });

  it('needs the phone portrait play to pass, not only another viewport', async () => {
    const { app, deps, buildId } = await published();
    const onlyLandscape = { ...playCheck(buildId, 'pass'), checks: [playCheck(buildId, 'pass').checks[1]] };
    await app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/play-checks`, {
      method: 'POST',
      headers,
      body: JSON.stringify(onlyLandscape),
    });
    const post = await app.request(`${operatorPrefix}/games/castle-game/prototype-reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(submission(buildId)),
    });
    expect(post.status).toBe(202);
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(0);
  });

  /* #2143: a starved landscape play says nothing about the phone play that passed. */
  it('posts on a phone portrait pass when the host could not run the landscape play', async () => {
    const { app, deps, buildId } = await published();
    await app.request(`${operatorPrefix}/games/castle-game/prototype-reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(submission(buildId)),
    });
    const recorded = await app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/play-checks`, {
      method: 'POST',
      headers,
      body: JSON.stringify(playCheck(buildId, 'inconclusive-host', 'pass')),
    });
    expect(recorded.status).toBe(201);
    expect(await recorded.json()).toMatchObject({ counted: true, review: { state: 'posted' } });
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(1);
  });

  it('never counts a pass while another viewport failed', async () => {
    const { app, deps, buildId } = await published();
    await app.request(`${operatorPrefix}/games/castle-game/prototype-reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(submission(buildId)),
    });
    const contradictory = playCheck(buildId, 'pass');
    contradictory.checks[1] = {
      ...contradictory.checks[1]!,
      verdict: 'fail',
      game: { step: 'tap Endless', reason: 'could not tap "Endless"', stills: [] },
    };
    await app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/play-checks`, {
      method: 'POST',
      headers,
      body: JSON.stringify(contradictory),
    });
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(0);
    const status = await app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/prototype-review`, {
      headers,
    });
    expect(await status.json()).toEqual({
      recorded: false,
      waiting: expect.stringContaining('failed its gameplay check'),
    });
  });

  /* A passing play whose round still cannot post must not look accounted for: the recorder says so and the gap scan lists it. */
  it('says why the round waits and lists the build as a gap when a held round cannot post after a pass', async () => {
    const { app, buildId } = await published();
    const held = await app.request(`${operatorPrefix}/games/castle-game/prototype-reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...submission(buildId), ticket: '2150', sourceTickets: ['2150'] }),
    });
    expect(held.status).toBe(202);
    const gaps = async () =>
      (
        (await (await app.request(`${operatorPrefix}/prototype-review-gaps`, { headers })).json()) as {
          gaps: { buildId: string }[];
        }
      ).gaps.map((gap) => gap.buildId);
    expect(await gaps()).toEqual([]);
    const recorded = await app.request(`${operatorPrefix}/games/castle-game/builds/${buildId}/play-checks`, {
      method: 'POST',
      headers,
      body: JSON.stringify(playCheck(buildId, 'pass')),
    });
    expect(recorded.status).toBe(201);
    expect(await recorded.json()).toMatchObject({
      counted: true,
      review: { state: 'waiting', reason: 'review_hold_unavailable' },
    });
    expect(await gaps()).toEqual([buildId]);
  });

  it('refuses a record for another build and requires the internal credential', async () => {
    const { app, buildId } = await published();
    const path = `${operatorPrefix}/games/castle-game/builds/${buildId}/play-checks`;
    expect((await app.request(path, { method: 'POST', body: '{}' })).status).toBe(401);
    const other = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(playCheck('build_other', 'pass')),
    });
    expect(other.status).toBe(400);
  });
});
