import type { SceneDoc, SceneEntry } from '@ogm/contracts';
import { sha256Canonical } from '@ogm/design-log';
import { afterEach, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { agentSceneRoutes } from '../src/internal/agent-scenes.js';
import type { listedScene } from '../src/scenes/settings.js';
import { ids, insertJob } from './budget/fixture.js';
import { asUser, makeApp } from './helpers.js';
import { cave, checkout, CHEST, cleanupSceneRoots, GROUND, setup } from './scenes-fixture.js';

afterEach(cleanupSceneRoots);

type Listed = ReturnType<typeof listedScene>;
type Head = { rev: number; doc: SceneDoc };

async function editor() {
  const deps = setup(checkout().root);
  const { app } = await makeApp(deps);
  async function call<T = unknown>(method: string, path: string, body?: unknown, headers = asUser(ids.creator)) {
    const response = await app.request(`/api/v1/games/${ids.game}${path}`, {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  }
  const list = async () => (await call<{ scenes: Listed[] }>('GET', '/editor/scenes')).body.scenes;
  return {
    deps,
    call,
    listed: async (id: string) => (await list()).find((scene) => scene.id === id),
    pool: async (query = '') => (await call<{ scenes: SceneEntry[] }>('GET', `/scenes${query}`)).body.scenes,
    /** Saves one more tile, as the map maker does. */
    async paint(scene: string, cell: string) {
      const { rev, doc } = (await call<Head>('GET', `/editor/scenes/${scene}`)).body;
      doc.layers.floor!.tiles![cell] = { asset: GROUND };
      return (await call<Head>('POST', `/editor/scenes/${scene}/revisions`, { baseRev: rev, doc })).body;
    },
  };
}

it('starts a new scene as an unnamed draft that plays once it is in the pool', async () => {
  const { call, listed, pool } = await editor();
  const created = await call<Head>('POST', '/editor/scenes', {});
  expect(created).toMatchObject({ status: 201, body: { rev: 1, doc: { scene: 'scene-1', packAdapter: 'models-3d' } } });
  expect(await listed('scene-1')).toMatchObject({ rev: 1, name: '', fields: {}, inPool: false, checked: false });
  /* A scene from before scene settings goes by its id and plays, as it always did. */
  expect(await listed('goblin-cave')).toMatchObject({ fields: {}, inPool: true, checked: false });
  expect(await listed('goblin-cave')).not.toHaveProperty('name');
  expect((await pool()).map(({ scene }) => scene)).toEqual(['goblin-cave']);

  const fields = { type: 'room', floors: [2, 3], chance: 35 };
  const settings = { name: ' Crypt hall ', fields, inPool: true };
  expect(await call('PATCH', '/editor/scenes/scene-1', settings)).toMatchObject({
    status: 200,
    body: { id: 'scene-1', name: 'Crypt hall', fields, inPool: true },
  });
  const ref = { scene: 'scene-1', rev: 1, hash: sha256Canonical(created.body.doc) };
  expect(await pool('?fields=1')).toEqual([expect.objectContaining({ scene: 'goblin-cave' }), { ...ref, fields }]);
  /* A web tab from before this passes the list on to a game that drops a message with a key it doesn't know. */
  expect((await pool())[1]).toEqual(ref);
});

it('says which scenes have nothing on them yet', async () => {
  const { call, listed } = await editor();
  const { doc } = (await call<Head>('POST', '/editor/scenes', {})).body;
  expect(await listed('scene-1')).toMatchObject({ empty: true });
  expect(await listed('goblin-cave')).not.toHaveProperty('empty');

  /* These answers take the scene's place in a list that is open. */
  const check = { rev: 1, fields: {}, refused: 'empty' };
  expect((await call('PUT', '/editor/scenes/scene-1/check', check)).body).toMatchObject({ empty: true });
  expect((await call('PATCH', '/editor/scenes/scene-1', { name: 'Crypt' })).body).toMatchObject({ empty: true });

  const objects = { chest: { asset: CHEST, layer: 'objects', pose: { x: 1, y: 1 } } };
  const drawn = { baseRev: 1, doc: { ...doc, objects } };
  expect((await call('POST', '/editor/scenes/scene-1/revisions', drawn)).status).toBe(200);
  expect(await listed('scene-1')).not.toHaveProperty('empty');
});

it('keeps a scene the game refused out of the pool until a later check accepts it', async () => {
  const { call, listed, paint, pool } = await editor();
  const check = (rev: number, refused: string | null, fields = {}) =>
    call('PUT', '/editor/scenes/goblin-cave/check', { rev, fields, refused });
  expect((await check(1, null)).status).toBe(200);
  expect(await listed('goblin-cave')).toMatchObject({ checked: true });

  expect((await check(1, 'door not connected')).status).toBe(200);
  expect(await listed('goblin-cave')).toMatchObject({ refused: 'door not connected', inPool: true });
  expect(await pool()).toEqual([]);

  const { rev } = await paint('goblin-cave', '2,2');
  expect(await listed('goblin-cave')).toMatchObject({ rev, refused: 'door not connected', checked: false });
  expect((await check(1, null)).status).toBe(409);
  expect(await pool()).toEqual([]);

  expect((await check(rev, null)).status).toBe(200);
  expect(await listed('goblin-cave')).not.toHaveProperty('refused');
  expect(await pool()).toHaveLength(1);

  /* The game accepted it with its old values, so new ones need a new answer. */
  await call('PATCH', '/editor/scenes/goblin-cave', { fields: { type: 'start' } });
  expect(await listed('goblin-cave')).toMatchObject({ checked: false });
  expect((await check(rev, null)).status).toBe(409);
  expect((await check(rev, null, { type: 'start' })).status).toBe(200);
  await call('PATCH', '/editor/scenes/goblin-cave', { fields: { type: 'start' }, name: 'Cave' });
  expect(await listed('goblin-cave')).toMatchObject({ checked: true, name: 'Cave' });
});

it('hides a deleted scene everywhere, keeps its id and history, and brings it back', async () => {
  const { call, deps, listed, paint, pool } = await editor();
  const saved = await paint('goblin-cave', '2,2');
  const read = `/scenes/goblin-cave?rev=${saved.rev}&hash=${sha256Canonical(saved.doc)}`;
  expect((await call('GET', read)).status).toBe(200);
  expect((await call('PATCH', '/editor/scenes/goblin-cave', { deleted: true })).status).toBe(200);

  expect(await listed('goblin-cave')).toBeUndefined();
  expect(await pool()).toEqual([]);
  for (const [method, path, body] of [
    ['GET', read],
    ['GET', '/editor/scenes/goblin-cave'],
    ['GET', '/editor/scenes/goblin-cave/history'],
    ['PATCH', '/editor/scenes/goblin-cave', { name: 'Back' }],
    ['POST', '/editor/scenes/goblin-cave/revisions', { baseRev: saved.rev, doc: saved.doc }],
    ['POST', '/editor/scenes', { from: 'goblin-cave' }],
  ] as const)
    expect((await call(method, path, body)).status, `${method} ${path}`).toBe(404);
  /* The repository still holds the scene's files: neither they nor an agent may bring it back. */
  expect((await call('POST', '/editor/scenes/goblin-cave')).status).toBe(409);
  insertJob(deps, { id: ids.running });
  deps.registry.ticketJobResolver = async (repo) => ({
    ...{ jobId: ids.running, gameId: ids.game, repo, kind: 'feature' },
    game: { title: 'Dusk Helm', family: 'any', pov: 'iso', genre: 'adventure', multiplayer: false },
  });
  const agents = createApp(deps);
  const identityForSecret = async () => ({ repo: 'instance/games', slug: 'dusk-helm' });
  agents.route('/internal', agentSceneRoutes({ identityForSecret }));
  const pulled = await agents.request('/internal/jobs/by-ticket/1300/scenes/goblin-cave/scoped', {
    headers: { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' },
  });
  expect(pulled.status).toBe(409);
  expect(await pulled.json()).toMatchObject({ error: { message: 'the creator deleted this scene' } });

  expect((await call('PATCH', '/editor/scenes/goblin-cave', { deleted: false })).status).toBe(200);
  expect(await listed('goblin-cave')).toMatchObject({ rev: saved.rev, inPool: true });
  expect(await pool()).toHaveLength(1);
});

it('copies a scene with its values as a draft, and never reuses the id of a deleted one', async () => {
  const { call, listed } = await editor();
  const fields = { theme: 'crypt' };
  await call('PATCH', '/editor/scenes/goblin-cave', { fields });
  const copy = await call<Head>('POST', '/editor/scenes', { from: 'goblin-cave', name: 'Goblin cave copy' });
  expect(copy.status).toBe(201);
  const id = copy.body.doc.scene;
  expect(copy.body.doc.layers.floor!.tiles).toEqual({
    '0,0': { ...cave().layers.floor!.tiles!['0,0'], lockedBy: 'creator' },
  });
  expect(await listed(id)).toMatchObject({ name: 'Goblin cave copy', fields, inPool: false, checked: false });

  await call('PATCH', `/editor/scenes/${id}`, { deleted: true });
  const next = await call<Head>('POST', '/editor/scenes', {});
  expect(next.status).toBe(201);
  expect([id, 'goblin-cave']).not.toContain(next.body.doc.scene);
});

it('lists a scene’s history and goes back to a revision with a new one', async () => {
  const { call, listed, paint } = await editor();
  const before = await paint('goblin-cave', '2,2');
  const after = await paint('goblin-cave', '3,3');
  const history = async () =>
    (await call<{ revisions: { rev: number }[] }>('GET', '/editor/scenes/goblin-cave/history')).body.revisions;
  expect(await history()).toMatchObject([
    { rev: 3, author: 'kevin', changes: 1 },
    { rev: 2, author: 'kevin', changes: 1 },
    { rev: 1, author: 'agent:1208', label: 'convert' },
  ]);

  const restored = await call<Head>('POST', '/editor/scenes/goblin-cave/restore', { rev: before.rev });
  expect(restored).toEqual({ status: 200, body: { rev: after.rev + 1, doc: before.doc } });
  expect((await history())[0]).toMatchObject({ rev: 4, label: 'Back to revision 2' });
  expect(await listed('goblin-cave')).toMatchObject({ rev: 4, checked: false });
  expect((await call('POST', '/editor/scenes/goblin-cave/restore', { rev: 9 })).status).toBe(409);
});

it('leaves scene settings to the game’s editors', async () => {
  const { call } = await editor();
  for (const [method, path, body] of [
    ['POST', '/editor/scenes', {}],
    ['PATCH', '/editor/scenes/goblin-cave', { deleted: true }],
    ['PUT', '/editor/scenes/goblin-cave/check', { rev: 1, fields: {}, refused: null }],
    ['GET', '/editor/scenes/goblin-cave/history'],
    ['POST', '/editor/scenes/goblin-cave/restore', { rev: 1 }],
  ] as const) {
    expect((await call(method, path, body, asUser(ids.other))).status, `${method} ${path}`).toBe(404);
    expect((await call(method, path, body, {})).status, `${method} ${path} signed out`).toBe(401);
  }
  const tooMany = { fields: { note: 'x'.repeat(5000) } };
  expect((await call('PATCH', '/editor/scenes/goblin-cave', tooMany)).status).toBe(400);
});
