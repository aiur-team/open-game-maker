import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { beforeEach, expect, it, vi } from 'vitest';

import { authContextFor } from '../../src/auth/routes.js';
import { createPreview } from '../../src/previews/store.js';
import { mintQaSession } from '../../src/qa/fixed-accounts.js';
import { builtFiles, ids, SHA, TICKET } from '../builds/fixtures.js';
import { INTERNAL_TOKEN, makeApp, makeDeps, seedAccounts, type TestUser } from '../helpers.js';

const browser = vi.hoisted(() => ({ checkReviewPlay: vi.fn(), acquireSlot: vi.fn(), release: vi.fn() }));
vi.mock('@ogm/gm-verify', () => ({ acquireSlot: browser.acquireSlot, checkReviewPlay: browser.checkReviewPlay }));

const previewOrigin = 'https://preview.example.test:8444';
const secondPreviewOrigin = 'https://second-preview.example.test:8444';
const fixedAdminEmail = 'qa-health-admin@app.example.test';
const unknownBuildId = 'preview-11111111-1111-4111-8111-111111111111';
const reviewPath = (buildId = unknownBuildId) =>
  `/g/${ids.game}/review-play-test?preview=${TICKET}&build=${buildId}&scenario=shared-well&p.scenario=shared-well`;
const listPath = `/api/v1/games/${ids.game}/previews`;
const internalHeaders = { 'x-ogm-internal': INTERNAL_TOKEN };

beforeEach(() => {
  browser.checkReviewPlay.mockReset();
  browser.acquireSlot.mockReset().mockResolvedValue({ release: browser.release });
  browser.release.mockClear();
});

async function setup(previewOrigins = [previewOrigin, secondPreviewOrigin]) {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  deps.config.previewOrigins = previewOrigins;
  const internal = (path: string, body: unknown, headers: Record<string, string>) =>
    app.request(`http://127.0.0.1/internal/qa/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const run = (url: string, headers: Record<string, string> = internalHeaders) =>
    internal('preview-play', { url }, headers);
  const as = (path: string, cookie: string) => app.request(`${previewOrigin}${path}`, { headers: { cookie } });
  return { app, deps, internal, run, as };
}

async function prepareInvitedPreview(deps: ReturnType<typeof makeDeps>) {
  const owner: TestUser = {
    kind: 'user',
    userId: ids.user,
    email: 'preview-owner@example.test',
    displayName: 'Owner',
    platformRole: 'none',
    capability: 'creator',
  };
  const player: TestUser = {
    kind: 'user',
    userId: 'u_invited-player',
    email: 'invited-player@example.test',
    displayName: 'Player',
    platformRole: 'none',
    capability: 'player',
  };
  seedAccounts(deps, [owner, player]);
  const createdAt = new Date().toISOString();
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: owner.userId,
      title: 'Private review game',
      slug: 'private-review-game',
      visibility: 'private',
      repoVisibility: 'private',
      githubOwner: 'fixture',
      githubRepo: 'games',
      githubPath: 'games/private-review-game',
      createdAt,
    })
    .run();
  deps.db
    .insert(schema.invitations)
    .values({
      id: 'invite-player',
      kind: 'play',
      email: player.email,
      tokenHash: 'test-token-hash',
      gameId: ids.game,
      inviterId: owner.userId,
      createdAt,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      acceptedAt: createdAt,
      acceptedBy: player.userId,
    })
    .run();
  deps.db
    .insert(schema.gameGrants)
    .values({
      gameId: ids.game,
      userId: player.userId,
      sourceInviteId: 'invite-player',
    })
    .run();
  const files = join(deps.config.gamesRoot, 'fixture');
  mkdirSync(files);
  const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', builtFiles(files), '.']);
  deps.registry.reviewHold = async () => false;
  const { buildId } = await createPreview(deps, ids.game, TICKET, SHA, archive);
  const { cookie } = await mintQaSession(deps.db, authContextFor(deps)!.auth, player.userId, deps.log);
  return { buildId, playerCookie: `${cookie.name}=${cookie.value}` };
}

it('opens the exact pinned preview as a freshly signed-in QA admin and as an invited player', async () => {
  const { app, deps, internal, run, as } = await setup();
  const { buildId, playerCookie } = await prepareInvitedPreview(deps);
  const path = reviewPath(buildId);
  const target = new URL(path, deps.config.appOrigin).href;
  const designPath = `${listPath}/${TICKET}/design?buildId=${buildId}`;
  expect((await as(`/api/v1/games/${ids.game}`, playerCookie)).status).toBe(200);
  /* Kevin 2026-12-17: whoever may play the game plays its previews, so the invited player opens the design. */
  expect((await as(designPath, playerCookie)).status).toBe(200);
  expect((await run(target, { cookie: playerCookie })).status).toBe(401);

  const health = await internal('health-session', { email: fixedAdminEmail, role: 'admin' }, internalHeaders);
  expect(health.status).toBe(200);
  const { cookie: healthCookie } = (await health.json()) as { cookie: { name: string; value: string } };
  for (const path of [listPath, designPath]) {
    const stale = await as(path, `${healthCookie.name}=${healthCookie.value}`);
    expect(stale.status).toBe(401);
    expect(await stale.json()).toEqual({ error: 'fresh_sign_in_required' });
  }

  let checkedCookie = '';
  browser.checkReviewPlay.mockImplementation(async (url: string, storage: unknown, cookie: string) => {
    expect(url).toBe(`${previewOrigin}${path}`);
    expect(storage).toBeUndefined();
    checkedCookie = cookie;
    const me = await as('/api/v1/me', cookie);
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ platformRole: 'admin', user: { email: fixedAdminEmail } });
    const list = await as(listPath, cookie);
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ previews: [{ ticket: TICKET, buildId }] });
    const design = await as(designPath, cookie);
    expect(design.status).toBe(200);
    expect(await design.json()).toMatchObject({ rev: 0, doc: { schemaVersion: 1, entities: {} } });
    const binding = await app.request(`${previewOrigin}/api/v1/artifacts/frame-bindings`, {
      method: 'POST',
      headers: { cookie, origin: previewOrigin, 'content-type': 'application/json', 'x-ogm-artifact-request': '1' },
      body: JSON.stringify({ id: 'a'.repeat(32), kind: 'preview', game: ids.game, build: buildId, ticket: TICKET }),
    });
    expect(binding.status).toBe(200);
    return { verdict: 'pass', durationMs: 60_000, scenarioUnchecked: 'legacy build declares no scenarios' };
  });

  const response = await run(target);
  await browser.checkReviewPlay.mock.results[0]?.value;
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ verdict: 'pass', durationMs: 60_000, scenarioUnchecked: true });
  expect(browser.checkReviewPlay).toHaveBeenCalledTimes(1);
  expect(browser.release).toHaveBeenCalledOnce();
  expect((await as('/api/v1/me', checkedCookie)).status).toBe(401);
  expect((await as('/api/v1/me', `${healthCookie.name}=${healthCookie.value}`)).status).toBe(200);
});

it('lets the platform QA session read and play a private preview while keeping its agent access read-only', async () => {
  const { app, deps, internal, as } = await setup();
  const { buildId } = await prepareInvitedPreview(deps);
  const email = 'qa-health-qa@app.example.test';
  const health = await internal('health-session', { email, role: 'qa' }, internalHeaders);
  expect(health.status).toBe(200);
  const { cookie: minted } = (await health.json()) as { cookie: { name: string; value: string } };
  const cookie = `${minted.name}=${minted.value}`;
  const me = await as('/api/v1/me', cookie);
  expect(me.status).toBe(200);
  const account = (await me.json()) as { platformRole: string; user: { id: string; email: string } };
  expect(account).toMatchObject({ platformRole: 'qa', user: { email } });
  expect(deps.db.select().from(schema.gameAccess).all()).toEqual([]);

  const list = await as(listPath, cookie);
  expect(list.status).toBe(200);
  expect(await list.json()).toMatchObject({ previews: [{ ticket: TICKET, buildId }] });
  const designPath = `${listPath}/${TICKET}/design?buildId=${buildId}`;
  const design = await as(designPath, cookie);
  expect(design.status).toBe(200);
  expect(await design.json()).toMatchObject({ rev: 0, doc: { schemaVersion: 1, entities: {} } });

  const noProof = await mintQaSession(deps.db, authContextFor(deps)!.auth, account.user.id, deps.log);
  const freshSignIn = await as(listPath, `${noProof.cookie.name}=${noProof.cookie.value}`);
  expect(freshSignIn.status).toBe(401);
  expect(await freshSignIn.json()).toEqual({ error: 'fresh_sign_in_required' });

  const headers = { cookie, origin: previewOrigin, 'content-type': 'application/json' };
  const binding = await app.request(`${previewOrigin}/api/v1/artifacts/frame-bindings`, {
    method: 'POST',
    headers: { ...headers, 'x-ogm-artifact-request': '1' },
    body: JSON.stringify({ id: 'a'.repeat(32), kind: 'preview', game: ids.game, build: buildId, ticket: TICKET }),
  });
  expect(binding.status).toBe(200);
  const dismiss = await app.request(`${previewOrigin}${listPath}/${TICKET}/${buildId}/dismiss`, {
    method: 'POST',
    headers,
  });
  expect(dismiss.status).toBe(403);
  expect(await dismiss.json()).toEqual({ error: 'forbidden' });
  expect((await as(`/api/v1/games/${ids.game}/editor/previews`, cookie)).status).toBe(403);

  deps.db
    .insert(schema.previewDismissals)
    .values({ buildId, gameId: ids.game, ticket: TICKET, dismissedAt: new Date().toISOString() })
    .run();
  const closedDesign = await as(designPath, cookie);
  expect(closedDesign.status).toBe(404);
  expect(await closedDesign.json()).toEqual({ error: 'preview_not_found' });
}, 60_000);

it('refuses unauthenticated calls, foreign routes and ambiguous pins before starting a browser or issuing a session', async () => {
  const { deps, internal, run } = await setup();
  const valid = new URL(reviewPath(), deps.config.appOrigin).href;
  const unauthenticated = await internal('preview-play', { url: valid }, {});
  expect(unauthenticated.status).toBe(401);
  for (const url of [
    `https://outside.example.test${reviewPath()}`,
    `${secondPreviewOrigin}${reviewPath()}`,
    valid.replace('/review-play-test', '/play'),
    valid.replace(`preview=${TICKET}&`, ''),
    valid.replace(unknownBuildId, 'build_123'),
    `${valid}&preview=${TICKET}`,
    `${valid}&build=${unknownBuildId}`,
  ]) {
    const response = await run(url);
    expect(response.status, url).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_preview_play_url' });
  }
  expect(browser.acquireSlot).not.toHaveBeenCalled();
  expect(browser.checkReviewPlay).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.session).all()).toEqual([]);
});

it('reports a managed check failure and releases the QA session when the browser throws', async () => {
  const { deps, run, as } = await setup();
  const url = `${previewOrigin}${reviewPath()}`;
  browser.checkReviewPlay
    .mockResolvedValueOnce({ verdict: 'fail', durationMs: 314, failure: 'access_denied', reason: 'internal detail' })
    .mockRejectedValueOnce(new Error('private browser error'));

  const failure = await run(url);
  expect(failure.status).toBe(200);
  expect(await failure.json()).toEqual({ verdict: 'fail', durationMs: 314, failure: 'access_denied' });
  const unavailable = await run(url);
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({ error: 'preview_play_unavailable' });
  expect(browser.release).toHaveBeenCalledTimes(2);
  expect(deps.db.select().from(schema.session).all()).toEqual([]);
  const cookies = browser.checkReviewPlay.mock.calls.map((call) => call[2] as string);
  expect(new Set(cookies).size).toBe(2);
  for (const cookie of cookies) expect((await as('/api/v1/me', cookie)).status).toBe(401);
});

it('requires a configured preview origin before starting the check', async () => {
  const { deps, run } = await setup([]);
  const response = await run(new URL(reviewPath(), deps.config.appOrigin).href);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'preview_origin_unavailable' });
  expect(browser.acquireSlot).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.session).all()).toEqual([]);
});
