import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, loadCatalog } from '@ogm/asset-cards';
import { afterEach, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogAssetRoutes } from '../src/catalog/assets.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const library = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'catalog-sound-'));
afterEach(() => rmSync(root, { recursive: true, force: true }));

/* The lists play each track at its level in a game, so they need the level with the track. */
it('lists a track with its measured level and loop', async () => {
  cpSync(library, root, { recursive: true });
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-music-loops' }] }));
  const catalogue = await loadCatalog(root, await buildIndex(root));
  const sound = { lufs: -8.9, peak: -0.1, loopable: false, loop: [0.534, 6.2] as [number, number] };
  const track = catalogue.assets.find(({ id }) => id.includes('infinite-descent'))!;
  track.sound = sound;
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'listener',
      email: 'listener@example.test',
      displayName: 'Listener',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  app.route(
    '/api/catalog',
    catalogAssetRoutes(async () => catalogue),
  );
  const response = await app.request('/api/catalog/browser', {
    method: 'POST',
    headers: { ...asUser('listener'), 'content-type': 'application/json' },
    body: JSON.stringify({ path: [], results: true, allowed: { ids: [track.id], packs: [], excluded: [] } }),
  });
  const { assets } = (await response.json()) as { assets: { id: string; sound?: object }[] };
  expect(assets).toMatchObject([{ id: track.id, sound }]);
  // A search also says where it found something, so that it can be narrowed in place.
  const search = await app.request('/api/catalog/browser', {
    method: 'POST',
    headers: { ...asUser('listener'), 'content-type': 'application/json' },
    body: JSON.stringify({ path: [], results: true, q: 'infinite descent' }),
  });
  expect(((await search.json()) as { found: object[] }).found).toEqual([{ id: 'audio', label: 'Audio', count: 1 }]);
}, 30_000);
