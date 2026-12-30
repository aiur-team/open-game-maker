import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { ids } from './budget/fixture.js';
import { asUser, makeApp } from './helpers.js';
import { CHEST, checkout, cleanupSceneRoots, setup } from './scenes-fixture.js';

afterEach(() => {
  cleanupSceneRoots();
  vi.unstubAllGlobals();
});

/** A copy in a repository of its own: no builder is registered for it, and the commit service keeps its checkout. */
async function copy(imported: boolean, available = true) {
  const { root, game } = checkout();
  if (imported) {
    mkdirSync(join(game, 'ogm'));
    for (const name of ['scenes', 'assets.lock.json']) renameSync(join(game, name), join(game, 'ogm', name));
    writeFileSync(join(game, 'ogm', 'gm.manifest.json'), '{}');
  }
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', game, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args]).toString();
  git('init', '-q');
  git('add', '--all');
  git('commit', '-qm', 'copy');
  const deps = setup(root);
  deps.db.delete(schema.gameDaemons).run();
  deps.db.update(schema.games).set({ githubOwner: 'studio', githubRepo: 'copy', githubPath: '' }).run();
  Object.assign(deps.config, { commitInternalUrl: 'http://commit.test', commitServiceToken: 'x'.repeat(32) });
  const asked = vi.fn<typeof fetch>(async () =>
    available
      ? Response.json({ path: game, commit: 'c' })
      : Response.json({ error: 'checkout_unavailable' }, { status: 503 }),
  );
  vi.stubGlobal('fetch', asked);
  const { app } = await makeApp(deps);
  const call = async <T>(path: string, body?: unknown) => {
    const response = await app.request(`/api/v1/games/${ids.game}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
  return { call, asked, head: git('rev-parse', 'HEAD').trim() };
}

it.each([
  ['a game of ours', false],
  ['an imported game', true],
])('lets the maker of a copy of %s edit it with all its pieces', async (_, imported) => {
  const { call, asked, head } = await copy(imported);
  const scene = await call<{ sprites: object }>('/editor/scenes/goblin-cave');
  expect(scene).toMatchObject({ status: 200, body: { rev: 1 } });
  expect(Object.keys(scene.body.sprites)).toContain(CHEST);
  expect((await call<{ scenes: unknown[] }>('/scenes')).body.scenes).toHaveLength(1);
  const source = await call<{ assets: { id: string }[] }>('/scenery/source');
  expect(source.body.assets.map(({ id }) => id)).toContain(CHEST);
  const palette = await call<{ palette: { items: { prefab: string }[] } }>('/editor/fallback');
  expect(palette.body.palette.items.map(({ prefab }) => prefab)).toContain(CHEST);

  expect((await call('/editor/scenes', { name: 'Mine' })).status).toBe(201);
  expect(await call('/branches', { name: 'Try' })).toMatchObject({
    status: 201,
    body: { forkPoint: { gitSha: head } },
  });
  expect((await call<{ assets: unknown[] }>('/scenery/source?branch=Try')).body.assets).toHaveLength(3);
  /* Opening the editor asks once. A new version asks again: it starts from what was saved a moment ago. */
  expect(asked).toHaveBeenCalledTimes(2);
  expect(asked.mock.calls[0]![0]).toBe(`http://commit.test/internal/games/${ids.game}/checkout`);
});

it('says that the files are out of reach, and asks again', async () => {
  const { call, asked } = await copy(false, false);
  expect((await call('/scenery/source')).status).toBe(404);
  expect((await call('/scenery/source')).status).toBe(404);
  expect(asked).toHaveBeenCalledTimes(2);
});
