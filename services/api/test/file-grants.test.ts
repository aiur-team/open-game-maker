import { rmSync } from 'node:fs';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { recentlySupersededBuild } from '../src/artifacts/published.js';
import { recordReleaseCheck } from '../src/releases/release-check-store.js';
import { isPlayableSnapshotBuild } from '../src/snapshots/playable-build.js';
import { writeHostGrants } from '../../../scripts/test/host-grant-file.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { asUser, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { list } from './private-assets-fixture.js';
import { ids, insertBuild, now, publish, setup } from './release-fixtures.js';

/* #3660: files the host granted to a private game stay private, also after the grant itself is gone. */

const commitHeaders = { authorization: `Bearer ${INTERNAL_TOKEN}`, 'x-ogm-service': 'commit' };
const operatorHeaders = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
const file = { path: 'data/places.lua', sha256: 'a'.repeat(64), allow: 'street-address' };

afterEach(() => vi.unstubAllEnvs());

type Made = Awaited<ReturnType<typeof standalone>>;

async function standalone() {
  const home = testTempDir('ogm-api-grants-');
  vi.stubEnv('HOME', home);
  const { deps, source, operations } = setup();
  deps.config.instanceAudience = 'private';
  deps.db.update(schema.games).set({ githubOwner: 'Example', githubRepo: 'Castle', githubPath: '' }).run();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const { app } = await makeApp(deps);
  const get = async (path: string) => (await app.request(`/internal/games/${path}`, { headers: commitHeaders })).json();
  return {
    deps,
    app,
    operations,
    get,
    grant: (files = [file]) =>
      writeHostGrants(home, { gameId: ids.game, slug: 'castle-game', repo: 'example/castle' }, files),
    // The commit service asks for this list before it checks any pull request.
    poll: async () => ((await get('active-repos')) as { repositories: { hostFileGrants?: true }[] }).repositories,
  };
}

const setVisibility = ({ deps }: Made, visibility: 'listed' | 'private') =>
  deps.db.update(schema.games).set({ visibility }).where(eq(schema.games.id, ids.game)).run();

const setLatest = ({ deps }: Made, buildId: string) =>
  deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();

/** What `gm publish` records with a build: whether it used grants, or an older or damaged record. */
function record({ deps }: Made, buildId: string, value: boolean | string | null) {
  const releaseNotesJson =
    typeof value === 'boolean'
      ? JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [], hostFileGrants: value })
      : value;
  deps.db.update(schema.builds).set({ releaseNotesJson }).where(eq(schema.builds.id, buildId)).run();
}

/** A listed game whose first release was built with grants and whose live one was not. */
async function listedAfterGrants() {
  const game = await standalone();
  const path = game.grant();
  await game.poll();
  record(game, ids.build, true);
  const { id: firstRelease } = (await (await publish(game.app)).json()) as { id: string };
  rmSync(path);
  record(game, ids.build2, false);
  setLatest(game, ids.build2);
  expect((await publish(game.app, ids.build2)).status).toBe(201);
  expect((await list(game.app)).status).toBe(200);
  return { game, firstRelease };
}

const rollback = ({ app }: Made, releaseId: string) =>
  app.request(`/api/v1/games/${ids.game}/rollback`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId }),
  });

describe('a private game with host file grants', () => {
  it('is not listed while the host grants it files, or while it serves a build that may hold some', async () => {
    const game = await standalone();
    expect((await publish(game.app)).status).toBe(201);
    setLatest(game, ids.build);
    record(game, ids.build, false);
    const path = game.grant();
    const refused = await list(game.app);
    expect(refused.status).toBe(409);
    const body = JSON.stringify(await refused.json());
    expect(body).toContain('private_assets_locked');
    expect(body).toContain('host grant file');
    expect(body).not.toContain(file.path);

    await game.poll();
    rmSync(path);
    for (const damaged of [null, '{', '{}', true] as const) {
      record(game, ids.build, damaged);
      expect((await list(game.app)).status, String(damaged)).toBe(409);
    }
    // The published release and main's latest build must both be clean: either one can be the served build.
    record(game, ids.build, false);
    setLatest(game, ids.build2);
    expect((await list(game.app)).status).toBe(409);
    record(game, ids.build2, false);
    expect((await list(game.app)).status).toBe(200);
  });

  it('counts an unreadable grant file as a grant, and an ordinary game stays as it was', async () => {
    const game = await standalone();
    expect((await publish(game.app)).status).toBe(201);
    record(game, ids.build, null);
    const path = game.grant([{ ...file, allow: 'everything' }]);
    expect((await list(game.app)).status).toBe(409);
    rmSync(path);
    game.grant([]);
    expect((await list(game.app)).status).toBe(200);
    expect(await game.get(`${ids.game}/repo`)).not.toHaveProperty('hadFileGrants');
  });

  it('is remembered before the commit service hears of the game, and for good', async () => {
    const game = await standalone();
    const remembered = () =>
      game.deps.db
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `host-file-grants:${ids.game}`))
        .all();
    const ordinary = await game.poll();
    expect(ordinary).toEqual([expect.not.objectContaining({ hostFileGrants: true })]);
    expect(remembered()).toEqual([]);
    const path = game.grant();
    expect(await game.poll()).toEqual([{ ...ordinary[0], hostFileGrants: true }]);
    expect(remembered()).toHaveLength(1);
    expect(await game.get(`${ids.game}/repo`)).toMatchObject({ gameId: ids.game, hadFileGrants: true });
    rmSync(path);
    expect(await game.poll()).toEqual(ordinary);
    expect(remembered()).toHaveLength(1);
    expect(await game.get(`${ids.game}/repo`)).toMatchObject({ gameId: ids.game, hadFileGrants: true });
  });
});

describe('a listed game that had host file grants', () => {
  it('never publishes or restores a build that may hold granted files', async () => {
    const { game, firstRelease } = await listedAfterGrants();
    for (const response of [await publish(game.app), await rollback(game, firstRelease)]) {
      expect(response.status).toBe(422);
      expect(JSON.stringify(await response.json())).toContain('may hold files the host granted');
    }
    expect(game.deps.db.select().from(schema.releases).all()).toHaveLength(2);
    setVisibility(game, 'private');
    expect((await publish(game.app)).status).toBe(201);
  });

  it('never falls back to such a build when the live release fails', async () => {
    const { game } = await listedAfterGrants();
    const live = () => game.deps.db.select().from(schema.games).get()!.publishedReleaseId;
    recordReleaseCheck(game.deps, ids.build2, 'passed');
    Object.assign(game.deps.config, { artifactReleaseGate: true, gameReleaseCheck: true });
    const failed = await game.app.request(`/internal/operator/games/castle-game/builds/${ids.build2}/release-check`, {
      method: 'POST',
      headers: operatorHeaders,
      body: JSON.stringify({ result: 'failed', releaseId: live() }),
    });
    expect(await failed.json()).toMatchObject({ publishResult: 'failed' });
    expect(live()).toBeNull();
  });

  it('closes old moments and a just replaced build', async () => {
    const game = await standalone();
    const path = game.grant();
    await game.poll();
    rmSync(path);
    game.deps.config.artifactReleaseGate = true;
    expect((await publish(game.app)).status).toBe(201);
    record(game, ids.build2, false);
    expect((await publish(game.app, ids.build2)).status).toBe(201);
    game.deps.sqlite
      .prepare(
        `INSERT INTO play_snapshots
           (id, game_id, build_id, save_schema_version, payload, name, author_id, created_at, playable_public)
         VALUES ('snap_old', ?, ?, 1, '{}', 'Old moment', ?, ?, 1)`,
      )
      .run(ids.game, ids.build, ids.user, now);
    const reachable = () => [
      isPlayableSnapshotBuild(game.deps, ids.game, ids.build, 'snap_old'),
      recentlySupersededBuild(game.deps, ids.game, ids.build, Date.parse(now)),
    ];
    expect(reachable()).toEqual([true, true]);
    setVisibility(game, 'listed');
    expect(reachable()).toEqual([false, false]);
    record(game, ids.build, false);
    expect(reachable()).toEqual([true, true]);
  });
});

describe('the leave to use host file grants', () => {
  it('is given to the pull request check only while the game, its repository and the instance are private', async () => {
    const game = await standalone();
    const given = async () => (await game.poll())[0]!.hostFileGrants;
    const set = (change: Partial<typeof schema.games.$inferInsert>) =>
      game.deps.db.update(schema.games).set(change).run();
    game.grant();
    for (const [change, restored] of [
      [{ visibility: 'listed' }, { visibility: 'private' }],
      [{ repoVisibility: 'public' }, { repoVisibility: 'private' }],
      [{ githubPath: 'games/castle-game' }, { githubPath: '' }],
    ] as const) {
      expect(await given()).toBe(true);
      set(change);
      expect(await given(), JSON.stringify(change)).toBeUndefined();
      set(restored);
    }
    expect(await given()).toBe(true);
    game.deps.config.instanceAudience = 'public';
    expect(await given()).toBeUndefined();
  });

  it('is given to a release or a restore, except of a build that was recorded without grants', async () => {
    const game = await standalone();
    const given = () =>
      game.operations
        .splice(0)
        .filter(({ kind }) => kind === 'release' || kind === 'restore_game')
        .map((op) => [op.kind, 'hostFileGrants' in op]);
    record(game, ids.build, true);
    const path = game.grant();
    const { id } = (await (await publish(game.app)).json()) as { id: string };
    expect(given()).toEqual([['release', true]]);
    expect(await game.get(`${ids.game}/repo`)).toMatchObject({ hadFileGrants: true });

    record(game, ids.build2, false);
    expect((await publish(game.app, ids.build2)).ok).toBe(true);
    expect(given()).toEqual([['release', false]]);

    expect((await rollback(game, id)).ok).toBe(true);
    const restored = [
      ['restore_game', true],
      ['release', true],
    ];
    expect(given()).toEqual(restored);

    rmSync(path);
    expect((await publish(game.app, ids.build2)).ok).toBe(true);
    expect((await rollback(game, id)).ok).toBe(true);
    expect(given()).toEqual([['release', false], ...restored.map(([kind]) => [kind, false])]);
  });
});
