import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import type { AppDeps } from '../../src/app/types.js';
import { MemoryBaseDocSource } from '../../src/design/base-doc.js';
import { checkRepoAccess } from '../../src/operator/repo-access.js';
import operatorRoutes, { prefix } from '../../src/operator/routes.js';
import { holdRound, latestPlayCheck, heldRound } from '../../src/review-rounds/play-checks.js';
import { createReviewRepoReader } from '../../src/review-rounds/github.js';
import { registerReviewIssues } from '../../src/review-rounds/issues.js';
import { seededApp, X } from '../admin-fixture.js';
import { ids, SHA, world } from '../builds/fixtures.js';
import { insertBuild } from '../release-fixtures.js';
import { INTERNAL_TOKEN } from '../helpers.js';

const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** GitHub as the API's token sees it: `answer` gives the status of each request. */
let answers: (path: string) => Response;
function github(answer: (path: string) => Response) {
  answers = answer;
  vi.stubGlobal('fetch', async (url: string) => answers(new URL(url).pathname));
  const attention = join(mkdtempSync(join(tmpdir(), 'repo-access-')), 'attention.md');
  vi.stubEnv('OGM_ASSET_CDN_ATTENTION', attention);
  return () => (existsSync(attention) ? readFileSync(attention, 'utf8').trim().split('\n') : []);
}
const refused = (status: number, extra: Record<string, string> = {}) => new Response('{}', { status, headers: extra });

function connect(deps: AppDeps) {
  registerReviewIssues(deps.registry, 'fixture-token');
  deps.registry.reviewRepoReadable = createReviewRepoReader('fixture-token');
}

/** A live build of a game in its own repository, whose round waits for a play and names a source ticket. */
function waiting() {
  const { app, deps } = world();
  app.route(prefix, operatorRoutes);
  connect(deps);
  deps.db.update(schema.games).set({ githubOwner: 'studio', githubRepo: 'own-game', githubPath: '' }).run();
  insertBuild(deps, new MemoryBaseDocSource(), { id: ids.build });
  deps.db.update(schema.builds).set({ gitSha: SHA }).run();
  holdRound(deps.db, ids.build, {
    id: 'd9428888-122b-4b0e-b1c8-9f7900000101',
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '42',
    sourceTickets: ['42'],
    sha: SHA,
    media: [{ kind: 'build', ref: ids.build }],
    question: 'Try the published build',
    works: [],
    limitations: [],
    decisionIds: [],
    clipStatus: 'unchecked',
  } as never);
  const device = { profile: 'phone', width: 390, height: 844, deviceScaleFactor: 1, browser: 'webkit' };
  const play = async (buildId = ids.build as string) => {
    const response = await app.request(`${prefix}/games/castle-game/builds/${buildId}/play-checks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        verdict: 'pass',
        build: { gameId: ids.game, buildId, corePin: null },
        checks: [{ verdict: 'pass', device: { ...device, isMobile: true, hasTouch: true }, path: ['open the game'] }],
      }),
    });
    return { status: response.status, body: (await response.json()) as object };
  };
  const rounds = () => deps.db.select().from(schema.reviewRounds).all().length;
  return { deps, play, rounds };
}

// Every deploy of such a game ended "the API did not record the play", though it had (#4549).
it.each([404, 403])('records a play and keeps its round waiting when GitHub answers %s', async (status) => {
  const attention = github(() => refused(status));
  const { deps, play, rounds } = waiting();
  const review = { state: 'waiting', reason: 'review_hold_unavailable' };
  expect(await play()).toEqual({ status: 201, body: { verdict: 'pass', counted: true, review } });
  expect(latestPlayCheck(deps.db, ids.build)).toMatchObject({ verdict: 'pass' });
  expect(await play()).toMatchObject({ status: 201, body: { review } });
  // One line for the repository, not one for each play; and the public log never names it.
  expect(attention()).toEqual([expect.stringContaining('studio/own-game')]);
  expect(JSON.stringify(deps.lines)).toContain('game_repository_unreadable');
  expect(JSON.stringify(deps.lines)).not.toContain('own-game');
  expect([rounds(), heldRound(deps.db, ids.build)]).toEqual([0, expect.anything()]);

  // Access is given: the next play posts the round. When it is lost again, the operator hears it again.
  github(() => Response.json({ labels: [] }));
  expect(await play()).toMatchObject({ status: 201, body: { review: { state: 'posted' } } });
  expect(rounds()).toBe(1);
  const again = github(() => refused(status));
  expect(await checkRepoAccess(deps, { owner: 'studio', name: 'own-game' })).toEqual({ repoAccess: 'denied' });
  expect(again()).toHaveLength(1);
});

it('answers for a recorded play whose round fails to post in any other way', async () => {
  github(() => Response.json({ labels: [] }));
  const { deps, play } = waiting();
  deps.sqlite.exec("CREATE TRIGGER full BEFORE INSERT ON review_rounds BEGIN SELECT RAISE(ABORT, 'disk'); END");
  expect(await play()).toMatchObject({
    status: 201,
    body: { counted: true, review: { state: 'waiting', reason: 'review_post_failed' } },
  });
  expect(heldRound(deps.db, ids.build)).toBeDefined();
});

// `gm` waits 20 s for the answer: a second question after one that timed out would take too long.
it('asks nothing more of a GitHub that does not answer', async () => {
  github(() => {
    throw new DOMException('timed out', 'TimeoutError');
  });
  const { deps, play } = waiting();
  deps.registry.reviewRepoReadable = vi.fn();
  expect(await play()).toMatchObject({ status: 201, body: { review: { state: 'waiting' } } });
  expect(deps.registry.reviewRepoReadable).not.toHaveBeenCalled();
});

it.each([
  ['the ticket is gone from a repository that can be read', (path: string) => (path.endsWith('/42') ? 404 : 200), {}],
  ['GitHub limits the rate', () => 403, { 'x-ratelimit-remaining': '0' }],
  ['GitHub asks to wait', () => 403, { 'retry-after': '60' }],
  ['GitHub limits the rate and says so only in words', () => 403, {}, 'You have exceeded a secondary rate limit'],
  ['GitHub is down', () => 502, {}],
])('blames no access when %s', async (_why, status, extra, body = '[]') => {
  const attention = github((path) => new Response(body, { status: status(path), headers: extra as HeadersInit }));
  const { play } = waiting();
  expect(await play()).toMatchObject({ status: 201, body: { review: { state: 'waiting' } } });
  expect(attention()).toEqual([]);
});

it('still refuses a play that it does not record', async () => {
  github(() => refused(404));
  const { play } = waiting();
  expect((await play('build_unknown')).status).toBe(404);
});

it.each([
  [404, { repoAccess: 'denied' }],
  [200, {}],
  [502, {}],
])('says at the registration when GitHub answers %s for the repository', async (status, expected) => {
  const attention = github(() => new Response('[]', { status }));
  const { app, deps } = await seededApp();
  connect(deps);
  const response = await app.request('/internal/operator/games', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      slug: 'fixture',
      title: 'Fixture',
      repo: { owner: 'studio', name: 'own-game', path: '' },
      daemon: { port: 4011, checkoutPath: '/srv/own-game' },
      ownerId: X.owner.userId,
      repoVisibility: 'private',
    }),
  });
  expect(response.status).toBe(201);
  const { repoAccess } = (await response.json()) as { repoAccess?: string };
  expect(repoAccess === undefined ? {} : { repoAccess }).toEqual(expected);
  expect(attention()).toHaveLength(status === 404 ? 1 : 0);
});
