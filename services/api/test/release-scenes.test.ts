import { existsSync } from 'node:fs';

import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { issueGrant } from '../src/artifacts/grants.js';
import { decideScene, recordSceneCheck } from '../src/scenes/settings.js';
import { blankScene } from '../src/scenes/store.js';
import { asUser } from './helpers.js';
import { ids, publish } from './release-fixtures.js';
import { game, SLUG } from './release-scenes-fixture.js';
import { host, stranger } from './room-build-fixture.js';

// #3947: Publish gives players the scenes that are finished at that moment, without a new build. Read as `stranger`,
// who plays the listed game and can't edit it.

afterEach(() => {
  vi.restoreAllMocks();
});

it('gives players every finished scene at Publish, with its values, and none before', async () => {
  const { paint, release, played, read, file } = await game();
  const fields = { type: 'room', chance: 35 };
  const hall = paint('hall', { fields });
  paint('draft', { inPool: false });
  paint('deleted', { deleted: true });
  paint('unchecked', {}, false);
  expect(await played()).toEqual([]);

  await release();
  expect(await played()).toEqual([{ ...hall, fields }]);
  expect(await (await read(hall)).json()).toMatchObject({ head: { rev: hall.rev } });
  /* The sealed build stays as it is. */
  expect(existsSync(file)).toBe(false);
});

it('takes out a scene that the build still holds, also the last one', async () => {
  const { deps, paint, release, played, read } = await game([{ rev: 1, doc: blankScene(SLUG, 'hall') }]);
  expect(await played()).toMatchObject([{ scene: 'hall', rev: 1 }]);
  paint('hall', { inPool: false });
  expect(await played()).toHaveLength(1);
  await release();
  expect(await played()).toEqual([]);
  expect((await read({ scene: 'hall', rev: 2, hash: 'a'.repeat(64) })).status).toBe(404);

  decideScene(deps.db, ids.game, 'hall', { inPool: true });
  await release();
  expect(await played()).toMatchObject([{ scene: 'hall', rev: 1 }]);
});

it('keeps what players had of a scene that is being changed', async () => {
  const { paint, release, played } = await game([{ rev: 1, doc: blankScene(SLUG, 'hall') }]);
  paint('hall');
  const second = paint('hall');
  await release();
  paint('hall', {}, false);
  await release();
  expect(await played()).toEqual([second]);
});

it('brings back the scenes of the release a rollback returns to', async () => {
  const { paint, release, rollback, played } = await game();
  const hall = paint('hall');
  const first = await release();
  const crypt = paint('crypt');
  await release();
  expect(await played()).toEqual([crypt, hall]);
  await rollback(first.id);
  expect(await played()).toEqual([hall]);
  /* And what was finished meanwhile is still there for the next one. */
  await release();
  expect(await played()).toEqual([crypt, hall]);
});

it('keeps the scenes of a match that began before the release', async () => {
  const { paint, release, played, read } = await game();
  const before = paint('hall');
  await release();
  const now = paint('hall');
  await release();
  expect(await played()).toEqual([now]);
  expect(await (await read(before)).json()).toMatchObject({ head: { rev: before.rev } });
  expect((await read({ ...now, rev: 9 })).status).toBe(409);
});

it('keeps the scenes of a saved game', async () => {
  const { deps, paint, release, played } = await game();
  const before = paint('hall');
  const { id: playableReleaseId } = await release();
  const save = {
    ...{ gameId: ids.game, buildId: ids.build, name: 'Before the crypt', authorId: host.userId, playablePublic: true },
    ...{ payload: '{}', saveSchemaVersion: 1, createdAt: new Date().toISOString() },
  };
  deps.db
    .insert(schema.playSnapshots)
    .values({ ...save, id: 'save-1', playableReleaseId })
    .run();
  /* A grant names the session it was issued in. */
  const dates = { createdAt: new Date(), updatedAt: new Date() };
  const { userId, email, displayName: name } = stranger;
  deps.db
    .insert(schema.user)
    .values({ id: userId, email: email!, name, emailVerified: true, ...dates })
    .onConflictDoNothing()
    .run();
  const expiresAt = new Date(Date.now() + 3_600_000);
  deps.db
    .insert(schema.session)
    .values({ id: `session-${userId}`, userId, token: 'token', expiresAt, ...dates })
    .run();
  deps.registry.principalResolvers.push(async (c) =>
    c.req.header('authorization') === 'Bearer token' ? (stranger as never) : null,
  );
  const headers = new Headers(asUser(userId));
  const grant = await issueGrant(deps, ids.game, ids.build, stranger.userId, headers, 'player', 'save-1');
  const now = paint('hall');
  await release();
  expect(await played(grant)).toEqual([before]);
  expect(await played()).toEqual([now]);
});

it('keeps what players had of a changed scene with a newer build as well', async () => {
  const { paint, release, played } = await game();
  const hall = paint('hall');
  await release();
  paint('hall', {}, false);
  await release(ids.build2);
  expect(await played(undefined, ids.build2)).toEqual([hall]);
});

it('keeps the newer finished scene of a new build while the creator changes it once more', async () => {
  const { paint, release, played, pack } = await game();
  paint('hall');
  await release();
  const packed = paint('hall');
  await pack(ids.build2);
  paint('hall', {}, false);
  await release(ids.build2);
  expect(await played(undefined, ids.build2)).toEqual([packed]);
});

it('takes the scenes along to a newer build, which starts from its own', async () => {
  const { paint, release, played } = await game([{ rev: 1, doc: blankScene(SLUG, 'from-the-first-build') }]);
  const hall = paint('hall');
  await release();
  await release(ids.build2);
  expect(await played(undefined, ids.build2)).toEqual([hall]);
});

it('leaves a game without a pool alone, and a release with the scenes of its build', async () => {
  const plain = await game(undefined, false);
  plain.paint('hall');
  await plain.release();
  expect(await plain.played()).toEqual([]);
  expect(plain.deps.db.select().from(schema.releaseScenePools).all()).toEqual([]);

  const packed = await game([{ rev: 1, doc: blankScene(SLUG, 'from-the-repository') }]);
  await packed.release();
  expect(await packed.played()).toMatchObject([{ scene: 'from-the-repository' }]);
  expect(packed.deps.db.select().from(schema.releaseScenePools).all()).toEqual([]);
});

it('refuses a release whose scenes are too large, and changes nothing', async () => {
  const { app, deps, paint, release, played } = await game();
  const hall = paint('hall');
  await release();
  const doc = { ...blankScene(SLUG, 'crypt'), bounds: { width: 9, height: 9 } };
  const tiles = Object.fromEntries(
    Array.from({ length: 40_000 }, (_, cell) => [`${cell},0`, { asset: 't3:castle/sprites/a-rather-long-name' }]),
  );
  doc.layers = { ...doc.layers, floor: { kind: 'tiles', order: 0, tiles } };
  deps.db
    .insert(schema.sceneHeads)
    .values({ gameId: ids.game, scene: 'crypt', rev: 1, doc: JSON.stringify(doc), updatedAt: 'now' })
    .run();
  recordSceneCheck(deps.db, ids.game, 'crypt', { rev: 1, fields: {}, refused: null });
  const answer = await publish(app);
  expect([answer.status, await answer.json()]).toEqual([409, { error: 'scene_pool_too_large' }]);
  expect(await played()).toEqual([hall]);
});
