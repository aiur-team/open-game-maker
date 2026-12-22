import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { editorLibraryRoutes, prefix } from '../src/editor-library/routes.js';
import { ids } from './budget/fixture.js';
import { asUser } from './helpers.js';
import { checkout, cleanupSceneRoots, setup } from './scenes-fixture.js';

afterEach(cleanupSceneRoots);

const url = `/api/v1/games/${ids.game}/editor/originals`;

function open() {
  const { root, game } = checkout();
  const app = createApp(setup(root));
  app.route(prefix, editorLibraryRoutes());
  return { app, lock: join(game, 'assets.lock.json') };
}

it('tells a game’s editors what each of its files was made from, and then what that one was made from', async () => {
  const { app, lock } = open();
  const [orc, axe] = ['t1:kenney-mini-dungeon/character-orc@2.0', 't1:kenney-mini-dungeon/weapon-axe@2.0'];
  const file = JSON.parse(readFileSync(lock, 'utf8')) as { assets: object[] };
  const made = {
    't3:dusk-helm/model/orc': [orc],
    't3:dusk-helm/model/orc-armed': ['t3:dusk-helm/model/orc', axe],
    't3:dusk-helm/model/own': [],
    't3:dusk-helm/model/round-a': ['t3:dusk-helm/model/round-b'],
    't3:dusk-helm/model/round-b': ['t3:dusk-helm/model/round-a'],
  };
  const entries = Object.entries(made).map(([id, derived_from]) => ({ ...file.assets.at(-1), id, derived_from }));
  writeFileSync(lock, JSON.stringify({ ...file, assets: [...file.assets, ...entries] }));

  expect((await app.request(url)).status).toBe(401);
  expect((await app.request(url, { headers: asUser(ids.other) })).status).toBe(404);
  const response = await app.request(url, { headers: asUser(ids.creator) });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({
    originals: {
      't3:dusk-helm/model/orc': [orc],
      't3:dusk-helm/model/orc-armed': ['t3:dusk-helm/model/orc', orc, axe],
      't3:dusk-helm/model/round-a': ['t3:dusk-helm/model/round-b', 't3:dusk-helm/model/round-a'],
      't3:dusk-helm/model/round-b': ['t3:dusk-helm/model/round-a', 't3:dusk-helm/model/round-b'],
    },
  });
});

it('has nothing to tell for a game with no readable lock', async () => {
  const { app, lock } = open();
  rmSync(lock);
  const response = await app.request(url, { headers: asUser(ids.creator) });
  expect(await response.json()).toEqual({ originals: {} });
});
