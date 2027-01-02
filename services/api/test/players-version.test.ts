import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildRefKey } from '@ogm/asset-cdn';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { startPlayersVersions } from '../src/promotions/players.js';
import { addPromotion, readPromotion } from '../src/review-rounds/promotion-store.js';
import { recordFailedRelease } from '../src/releases/release-check-store.js';
import { asUser, INTERNAL_TOKEN } from './helpers.js';
import { store, storeDir, TOKEN, world } from './promotions-world.js';
import { ids, publish } from './release-fixtures.js';

const PROD = 'https://prod.example.test';
const running: { stop: () => void }[] = [];
afterEach(() => {
  running.splice(0).forEach(({ stop }) => stop());
  vi.unstubAllEnvs();
});

/** The studio with its production, and the clock that brings versions there, which a test moves on by hand. */
async function online() {
  const w = await world();
  Object.assign(w.studio.config, { identitySource: 'prod', prodApiUrl: PROD, promotionToken: TOKEN });
  w.studio.frameRuntimeSource = 'var OGMFrameRuntime = {};';
  const real = globalThis.fetch;
  const net = { down: false, posts: [] as string[], before: async () => {} };
  vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.origin !== PROD) return real(input, init);
    if (net.down) throw new TypeError('fetch failed');
    if (init.method === 'POST') {
      await net.before();
      net.posts.push((JSON.parse(String(init.body)) as { version: string }).version);
    }
    return w.app.request(url.pathname + url.search, init);
  });
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  running.push(startPlayersVersions(w.studio, 1_000));
  /** What the Versions page gets. */
  const shown = async () => {
    const answer = await w.studioApp.request(`/api/v1/games/${ids.game}/releases`, { headers: asUser(ids.user) });
    return ((await answer.json()) as { players: { state: string; version?: string; reason?: string } }).players;
  };
  const later = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);
  const until = (expected: object) => vi.waitFor(async () => expect(await shown()).toEqual(expected), 20_000);
  const press = async (path: string, body: object) => {
    const answer = await w.studioApp.request(`/api/v1/games/${ids.game}/${path}`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(answer.status, await answer.clone().text()).toBe(201);
    return (await answer.json()) as { id: string; version: string; buildId: string };
  };
  const releaseOf = (buildId: string) =>
    w.studio.db.select().from(schema.releases).where(eq(schema.releases.buildId, buildId)).get()!;
  const gmPromote = async () => {
    const answer = await w.studioApp.request('/internal/operator/games/castle-game/promote', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN },
    });
    return (await answer.json()) as { players: { state: string; version?: string } };
  };
  return { ...w, net, shown, later, until, press, releaseOf, gmPromote };
}

it('brings what a person releases and rolls back in the app to players by itself', async () => {
  const w = await online();
  expect(await w.shown()).toEqual({ state: 'saving' });
  await w.until({ state: 'live', version: w.v2.version });
  expect(await w.open(w.v2)).toEqual({ title: 'Game', design: 200, pass: 200 });

  const back = await w.press('rollback', { releaseId: w.releaseOf(w.v1.buildId).id });
  // Not "live" before players have it, and it says what they have instead.
  expect(await w.shown()).toEqual({ state: 'saving', version: w.v2.version });
  await w.later(2);
  await w.until({ state: 'live', version: back.version });
  expect(await w.open({ ...w.v1, version: back.version })).toEqual({ title: 'Game', design: 200, pass: 200 });
  expect(await w.history()).toEqual([back.version, w.v2.version]);
});

it('leaves players on the version before while production is down, says so, reports it and tries again', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  const attention = join(mkdtempSync(join(tmpdir(), 'players-version-')), 'attention.md');
  vi.stubEnv('OGM_ASSET_CDN_ATTENTION', attention);

  w.net.down = true;
  const back = await w.press('rollback', { releaseId: w.releaseOf(w.v1.buildId).id });
  await w.later(2);
  await w.until({ state: 'retrying', reason: 'unreachable', version: w.v2.version });
  expect(await w.open(w.v2)).toEqual({ title: 'Game', design: 200, pass: 200 });
  await w.later(200);
  await vi.waitFor(() => expect(readFileSync(attention, 'utf8')).toContain('has not reached players'));
  await w.later(1_200);
  // Once for each version, however long it takes.
  expect(readFileSync(attention, 'utf8').trim().split('\n')).toHaveLength(1);

  w.net.down = false;
  await w.later(301);
  await w.until({ state: 'live', version: back.version });
});

it('uploads files that the store lost before it sends the version', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  rmSync(join(storeDir, buildRefKey(ids.game, w.v1.buildId)));
  const down = vi.spyOn(store, 'put').mockRejectedValue(new Error('store down'));
  // The store is down at the release, so the version goes live in the studio without its files there.
  const back = await w.press('rollback', { releaseId: w.releaseOf(w.v1.buildId).id });
  await w.later(2);
  await w.until({ state: 'retrying', reason: 'files', version: w.v2.version });
  expect(await w.open(w.v2)).toMatchObject({ design: 200, pass: 200 });
  down.mockRestore();
  await w.later(40);
  await w.until({ state: 'live', version: back.version });
});

it('does not undo an operator who went back in production, but brings the next version, and no script does either', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  expect((await w.promote(w.v1)).status).toBe(201);
  w.net.posts.length = 0;
  await w.later(61);
  await w.until({ state: 'held', version: w.v1.version });
  await w.later(300);
  expect(w.net.posts).toEqual([]);

  // A script that asks for the newest version does not decide that; `gm promote --version` does.
  expect((await w.gmPromote()).players).toEqual({ state: 'held', version: w.v1.version });
  expect(w.net.posts).toEqual([]);
  const next = (await (await publish(w.studioApp, w.v1.buildId)).json()) as { version: string };
  await w.later(2);
  await w.until({ state: 'live', version: next.version });
});

it('follows the release check back to the version before', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  const [good, bad] = [w.releaseOf(w.v1.buildId), w.releaseOf(w.v2.buildId)];
  expect((await w.promote(w.v1)).status).toBe(201);
  expect((await w.promote(w.v2)).status).toBe(201);
  recordFailedRelease(w.studio, bad.id, bad.buildId, 'hash');
  w.studio.db.update(schema.games).set({ publishedReleaseId: good.id }).run();
  await w.later(2);
  await w.until({ state: 'live', version: w.v1.version });
  expect((await w.history())[0]).toBe(w.v1.version);
});

const proof = (buildId: string) => eq(schema.appMeta.key, `input-check:${buildId}`);

it('holds a version whose build has not passed its input check, says so, and sends it once it has', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  expect((await w.promote(w.v1)).status).toBe(201);
  const kept = w.studio.db.select().from(schema.appMeta).where(proof(w.v2.buildId)).get()!;
  w.studio.db.delete(schema.appMeta).where(proof(w.v2.buildId)).run();
  /* As on a production that never had the version. */
  w.prod.sqlite.exec(`DELETE FROM game_promotions WHERE version = '${w.v2.version}'`);
  w.net.posts.length = 0;
  await w.later(70);
  await w.until({ state: 'held', version: w.v1.version, reason: 'unchecked' });
  expect((await w.gmPromote()).players.state).toBe('held');
  expect(w.net.posts).toEqual([]);
  w.studio.db.insert(schema.appMeta).values(kept).run();
  await w.later(400);
  await w.until({ state: 'live', version: w.v2.version });
});

/* The release check goes back by itself, to a build whose own record may be gone by then. */
it('takes players back by itself to a version they had, whatever became of its record', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  const [good, bad] = [w.releaseOf(w.v1.buildId), w.releaseOf(w.v2.buildId)];
  expect((await w.promote(w.v1)).status).toBe(201);
  expect((await w.promote(w.v2)).status).toBe(201);
  w.studio.db.delete(schema.appMeta).where(proof(w.v1.buildId)).run();
  recordFailedRelease(w.studio, bad.id, bad.buildId, 'hash');
  w.studio.db.update(schema.games).set({ publishedReleaseId: good.id }).run();
  await w.later(2);
  await w.until({ state: 'live', version: w.v1.version });
});

it.each([
  ['a private game', "visibility = 'private'"],
  ['a coming game', "release_state = 'coming_soon'"],
  ['a test game', 'test = 1'],
  ['a delisted game', "delisted_at = '2026-12-24T00:00:00.000Z'"],
])('sends no version of %s', async (_what, change) => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  w.studio.sqlite.exec(`UPDATE games SET ${change}`);
  w.net.posts.length = 0;
  w.studio.db
    .update(schema.games)
    .set({ publishedReleaseId: w.releaseOf(w.v1.buildId).id })
    .run();
  await w.later(120);
  expect((await w.gmPromote()).players).toEqual({ state: 'here' });
  expect(w.net.posts).toEqual([]);
});

it('keeps a studio with an old copy of the database from taking players back', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  // Production moved on, with versions that this copy has never heard of.
  w.prod.sqlite.exec("UPDATE game_promotions SET version = '9.0.0'");
  w.net.posts.length = 0;
  await w.later(61);
  await w.until({ state: 'held', version: '9.0.0', reason: 'unknown_version' });
  expect(w.net.posts).toEqual([]);
});

it('sends each version once when a script asks at the same time, and never an older one after a newer one', async () => {
  const w = await online();
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  const before = vi.fn(() => gate);
  w.net.before = before;
  /* "saving" also shows a moment before the version is on its way, and until then a newer one replaces it. */
  await vi.waitFor(() => expect(before).toHaveBeenCalled());
  expect(await w.shown()).toEqual({ state: 'saving' });
  const asked = [w.gmPromote(), w.gmPromote()];
  // Another version goes live while the first one is on its way.
  const back = await w.press('rollback', { releaseId: w.releaseOf(w.v1.buildId).id });
  await w.later(5);
  open();
  for (const { players } of await Promise.all(asked)) expect(players).toEqual({ state: 'live', version: back.version });
  expect(w.net.posts).toEqual([w.v2.version, back.version]);
  expect(await w.history()).toEqual([back.version, w.v2.version]);
});

// Production went back to an older copy of its database, and the version does not arrive again.
it('does not call a version live that players lost', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  w.prod.sqlite.exec(`UPDATE game_promotions SET version = '${w.v1.version}', idempotency_key = 'other'`);
  w.net.before = () => Promise.reject(new TypeError('fetch failed'));
  expect((await w.gmPromote()).players).toEqual({
    state: 'retrying',
    version: w.v1.version,
    reason: 'unreachable',
  });
});

it('refuses to go back to a build that can never reach players, before anything changes', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  rmSync(join(w.studio.config.gamesRoot, ids.game, w.v1.buildId, 'assets', 'cache-plan.json'));
  const answer = await w.studioApp.request(`/api/v1/games/${ids.game}/rollback`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId: w.releaseOf(w.v1.buildId).id }),
  });
  expect([answer.status, await answer.json()]).toEqual([409, { error: 'build_too_old' }]);
});

it('takes a game out of sight that went private while its version was on the way', async () => {
  const w = await online();
  w.net.before = async () => {
    w.studio.sqlite.exec("UPDATE games SET visibility = 'private'");
  };
  await vi.waitFor(() => expect(w.net.posts).toEqual([w.v2.version]));
  await vi.waitFor(() =>
    expect(w.prod.sqlite.prepare('SELECT visibility FROM games').all()).toEqual([{ visibility: 'private' }]),
  );
});

it('says nothing about players on a studio that is the production', async () => {
  const w = await world();
  const answer = await w.studioApp.request(`/api/v1/games/${ids.game}/releases`, { headers: asUser(ids.user) });
  expect(await answer.json()).not.toHaveProperty('players');
});

it('keeps an approved edit from players until nobody plays, also when its promotion failed (#5324)', async () => {
  const w = await online();
  await w.until({ state: 'live', version: w.v2.version });
  expect((await w.promote(w.v1)).status).toBe(201);
  /* As on a production that never had the version. */
  w.prod.sqlite.exec(`DELETE FROM game_promotions WHERE version = '${w.v2.version}'`);
  const { gitSha: mergeSha } = w.studio.db
    .select()
    .from(schema.builds)
    .where(eq(schema.builds.id, w.v2.buildId))
    .get()!;
  const edit = { gameId: ids.game, roundId: 'r', ticket: '12', sha: 's', mergeSha, createdAt: '', stepAt: '' };
  addPromotion(w.studio.db, { ...edit, step: 'failed', repairTicket: 1 });
  const program = join(mkdtempSync(join(tmpdir(), 'who-plays-')), 'plays');
  const answers = (code: number) => writeFileSync(program, `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
  answers(75);
  vi.stubEnv('OGM_PLAY_CHECK_COMMAND', program);
  w.net.posts.length = 0;
  const reaches = (state: object) =>
    vi.waitFor(async () => {
      await w.later(5);
      expect(await w.shown()).toEqual({ ...state, version: w.v1.version });
    }, 20_000);
  await reaches({ state: 'saving' });
  /* Production fails in between, and after that it waits for the players as before. */
  w.net.down = true;
  await reaches({ state: 'retrying', reason: 'unreachable' });
  w.net.down = false;
  await reaches({ state: 'saving' });
  await vi.waitFor(() => expect(readPromotion(w.studio.db, ids.game, '12')).toMatchObject({ waitsFor: 'somebody' }));
  expect((await w.gmPromote()).players).toEqual({ state: 'saving', version: w.v1.version });
  /* A save makes a new version of the same build, which still holds the edit that waits. */
  const save = { ...w.releaseOf(w.v2.buildId), id: 'rel_save', seq: 99, version: '9.9.9', gitTag: 'save' };
  w.studio.db.insert(schema.releases).values(save).run();
  w.studio.db.update(schema.games).set({ publishedReleaseId: 'rel_save' }).where(eq(schema.games.id, ids.game)).run();
  await reaches({ state: 'saving' });
  expect((await w.gmPromote()).players).toEqual({ state: 'saving', version: w.v1.version });
  expect(w.net.posts).toEqual([]);
  answers(0);
  await w.later(70);
  await w.until({ state: 'live', version: '9.9.9' });
  expect(readPromotion(w.studio.db, ids.game, '12')).not.toHaveProperty('waitsFor');
});
