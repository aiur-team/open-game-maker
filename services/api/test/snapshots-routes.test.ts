import { snapshotsPath } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ensureMainBranch } from '../src/design/store.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-12-10T16:00:00.000Z';
const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  privateGame: 'g_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  owner: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  player: 'u_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  privateBuild: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ',
} as const;

const user = (userId: string, email: string): TestUser => ({
  kind: 'user',
  userId,
  email,
  platformRole: 'none',
  capability: 'player',
});

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [
    user(ids.owner, 'owner@example.test'),
    user(ids.player, 'player@example.test'),
    { kind: 'user', userId: 'u-qa', email: 'qa@example.test', platformRole: 'qa', capability: 'creator' },
  ]);
  deps.db
    .insert(schema.games)
    .values([
      {
        id: ids.game,
        ownerId: ids.owner,
        title: 'Cellar',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: now,
      },
      {
        id: ids.privateGame,
        ownerId: ids.owner,
        title: 'Secret',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now,
      },
    ])
    .run();
  for (const [gameId, buildId, branchId] of [
    [ids.game, ids.build, 'branch_1'],
    [ids.privateGame, ids.privateBuild, 'branch_2'],
  ] as const) {
    ensureMainBranch(deps.sqlite, gameId, { id: branchId, now: new Date(now) });
    const directory = join(deps.config.gamesRoot, gameId, buildId);
    mkdirSync(join(directory, 'design'), { recursive: true });
    writeFileSync(join(directory, '.complete'), 'complete');
    writeFileSync(
      join(directory, 'design', 'design.json'),
      JSON.stringify({ schemaVersion: 1, globals: {}, entities: {} }),
    );
    deps.db
      .insert(schema.builds)
      .values({
        id: buildId,
        gameId,
        branchId,
        gitSha: 'a'.repeat(40),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 3,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: directory,
        createdAt: now,
      })
      .run();
    deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(buildId, branchId);
  }
  return makeApp(deps);
}

const save = { saveSchemaVersion: 3, data: { room: 'boss-door', hp: 2 }, thumbnail: 'data:image/webp;base64,YWJj' };
const playingDesign = (buildId: string) => ({
  rev: 0,
  buildId,
  doc: { schemaVersion: 1, globals: {}, entities: {} },
});

function post(app: Awaited<ReturnType<typeof setup>>['app'], userId: string, body: unknown, gameId: string = ids.game) {
  return app.request(`/api/v1${snapshotsPath(gameId)}`, {
    method: 'POST',
    headers: { ...asUser(userId), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('snapshot routes', () => {
  it('keeps a named moment of play that another device opens, without touching any save slot', async () => {
    const { app, deps } = await setup();
    const created = await post(app, ids.player, {
      buildId: ids.build,
      name: ' Boss door ',
      save,
      playingDesign: playingDesign(ids.build),
    });
    expect(created.status).toBe(201);
    const snapshot = (await created.json()) as { id: string };
    expect(snapshot).toMatchObject({
      id: expect.stringMatching(/^snap_/u),
      gameId: ids.game,
      buildId: ids.build,
      saveSchemaVersion: 3,
      name: 'Boss door',
      authorId: ids.player,
      thumbnail: save.thumbnail,
    });
    expect(snapshot).not.toHaveProperty('save');

    const opened = await app.request(`/api/v1${snapshotsPath(ids.game, snapshot.id)}`, { headers: asUser(ids.owner) });
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({ id: snapshot.id, save });
    expect(deps.sqlite.prepare('SELECT count(*) AS n FROM save_slots').get()).toEqual({ n: 0 });
    expect(deps.sqlite.prepare('SELECT count(*) AS n FROM save_revisions').get()).toEqual({ n: 0 });
  });

  it('opens a snapshot only under its own game and only for someone who may play it', async () => {
    const { app } = await setup();
    const created = await post(
      app,
      ids.owner,
      { buildId: ids.privateBuild, name: 'Vault', save, playingDesign: playingDesign(ids.privateBuild) },
      ids.privateGame,
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    expect((await app.request(`/api/v1${snapshotsPath(ids.game, id)}`, { headers: asUser(ids.owner) })).status).toBe(
      404,
    );
    expect(
      (await app.request(`/api/v1${snapshotsPath(ids.privateGame, id)}`, { headers: asUser(ids.player) })).status,
    ).toBe(404);
    expect(
      (await post(app, ids.player, { buildId: ids.privateBuild, name: 'Vault', save }, ids.privateGame)).status,
    ).toBe(404);
    expect(
      (await app.request(`/api/v1${snapshotsPath(ids.game, 'snap_nope')}`, { headers: asUser(ids.owner) })).status,
    ).toBe(404);
  });

  it('refuses an unnamed, malformed or oversized snapshot', async () => {
    const { app } = await setup();
    expect((await post(app, ids.player, { buildId: ids.build, name: '  ', save })).status).toBe(400);
    expect((await post(app, ids.player, { buildId: ids.build, name: 'x', save: { data: 1 } })).status).toBe(400);
    const huge = { buildId: ids.build, name: 'Huge', save: { saveSchemaVersion: 1, data: 'x'.repeat(700 * 1024) } };
    expect((await post(app, ids.player, huge)).status).toBe(413);
  });

  it('allows QA to capture a snapshot while keeping other writes read-only', async () => {
    const { app } = await setup();
    const editorDesign = { rev: 0, buildId: ids.build, doc: { schemaVersion: 1, globals: {}, entities: {} } };
    expect((await post(app, 'u-qa', { buildId: ids.build, name: 'QA moment', save, editorDesign })).status).toBe(201);
    expect(
      (
        await app.request(`/api/v1/games/${ids.game}`, {
          method: 'PATCH',
          headers: { ...asUser('u-qa'), 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403);
  });
});
