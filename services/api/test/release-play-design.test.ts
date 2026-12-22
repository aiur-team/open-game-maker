import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { getDesignRuntime } from '../src/design/routes.js';
import { appendTransaction } from '../src/design/store.js';
import { asUser, installUsers, makeApp } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

it('loads the requested live release design for QA without changing ordinary build reads', async () => {
  const { deps, source } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const design = join(deps.config.gamesRoot, ids.game, ids.build, 'design');
  mkdirSync(design);
  writeFileSync(join(design, 'design.json'), JSON.stringify(designDoc()));
  installUsers(deps, [
    { kind: 'user', userId: 'u-capture', email: 'capture@example.test', platformRole: 'qa', capability: 'creator' },
  ]);
  const { app } = await makeApp(deps);
  const first = await publish(app);
  expect(first.status).toBe(201);
  const old = (await first.json()) as { id: string };
  appendTransaction(deps.sqlite, {
    gameId: ids.game,
    branchId: ids.main,
    baseRev: 0,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Tune gravity',
    baseBuildId: ids.build,
    commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value: 3 }],
    patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 3 }],
    inverse: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 9.8 }],
  });
  const second = await publish(app);
  expect(second.status).toBe(201);
  const release = (await second.json()) as { id: string };

  const headers = asUser('u-capture');
  const route = (buildId: string, releaseId?: string) =>
    `/api/v1/games/${ids.game}/builds/${buildId}/design${releaseId ? `?release=${releaseId}` : ''}`;
  expect(await (await app.request(route(ids.build), { headers })).json()).toMatchObject({
    rev: 0,
    doc: { globals: { 'world.gravity': 9.8 } },
  });
  const exact = await app.request(route(ids.build, release.id), { headers });
  expect(exact.status).toBe(200);
  expect(await exact.json()).toMatchObject({ rev: 1, doc: { globals: { 'world.gravity': 3 } } });
  expect((await app.request(route(ids.build, old.id), { headers })).status).toBe(404);
  expect((await app.request(route(ids.build2, release.id), { headers })).status).toBe(404);
  expect((await app.request(`${route(ids.build, release.id)}&snapshot=snapshot_1`, { headers })).status).toBe(400);
  expect((await app.request(route(ids.build, release.id))).status).toBe(401);
});

it('publishes and serves an edit to a control the build design holds no value for', async () => {
  const { deps, source } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  installUsers(deps, [
    { kind: 'user', userId: 'u-player', email: 'player@example.test', platformRole: 'none', capability: 'player' },
  ]);
  const { app } = await makeApp(deps);
  getDesignRuntime(deps).source = source;
  appendTransaction(deps.sqlite, {
    gameId: ids.game,
    branchId: ids.main,
    baseRev: 0,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Tune start floor',
    baseBuildId: ids.build,
    commands: [{ op: 'set', control: 'tuning.startfloor', targets: 'global', value: 2 }],
    patches: [{ op: 'add', path: ['globals', 'tuning.startfloor'], value: 2 }],
    inverse: [{ op: 'remove', path: ['globals', 'tuning.startfloor'] }],
  });

  const response = await publish(app);
  expect(response.status).toBe(201);
  const release = (await response.json()) as { id: string };
  const played = await app.request(`/api/v1/games/${ids.game}/builds/${ids.build}/design?release=${release.id}`, {
    headers: asUser('u-player'),
  });
  expect(played.status).toBe(200);
  expect(await played.json()).toMatchObject({ doc: { globals: { 'world.gravity': 9.8, 'tuning.startfloor': 2 } } });
});
