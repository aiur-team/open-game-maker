import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildCatalog,
  openPublishedCatalog,
  writeCatalogSnapshot,
  type CardIndex,
  type CatalogAsset,
} from '@ogm/asset-cards';
import { Hono } from 'hono';
import { expect, it } from 'vitest';

import type { ApiBindings } from '../src/app/types.js';
import { catalogAssetRoutes } from '../src/catalog/assets.js';

const index: CardIndex = {
  version: 4,
  built: new Date(0).toISOString(),
  vocab: '2026-10-27',
  cards: [],
  collections: {},
  soundSets: [],
  errors: [],
};

function candidate(id: string, fields: Partial<CatalogAsset> = {}): CatalogAsset {
  return {
    id,
    title: id,
    kind: 'model',
    rigId: 'rig:hero',
    pack: { id: 'test', title: 'Test', vendor: 'Test', storeUrl: null },
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'in-build', attribution: null },
    license: 'CC0',
    aiGenerated: false,
    style: null,
    tags: [],
    previews: { source: '/api/catalog/assets/hero/media/source' },
    usedIn: [],
    clips: [],
    ...fields,
  };
}

it.each(['memory', 'snapshot'])('finds playable models by exact rig before paging (%s)', async (mode) => {
  const root = await mkdtemp(join(tmpdir(), 'catalog-model-rig-'));
  try {
    const catalogue = buildCatalog(index, []);
    catalogue.assets = [
      candidate('a-wrong-rig', { rigId: 'rig:other' }),
      candidate('b-missing-source', { previews: {} }),
      candidate('c-motion-library', { kind: 'animation', targetRigId: 'rig:hero' }),
      candidate('hero'),
    ];
    if (mode === 'snapshot') await writeCatalogSnapshot(root, catalogue, index, Date.now());
    const source = mode === 'snapshot' ? openPublishedCatalog(root) : catalogue;
    expect(source).toBeDefined();

    const app = new Hono<ApiBindings>().use('*', async (c, next) => {
      c.set('principal', {
        kind: 'user',
        userId: 'rig-finder',
        email: 'rig-finder@example.test',
        displayName: 'Rig finder',
        platformRole: 'none',
        capability: 'creator',
      });
      await next();
    });
    app.route(
      '/api/catalog',
      catalogAssetRoutes(async () => source),
    );
    for (const kind of ['', '&kind=model']) {
      const response = await app.request(`/api/catalog/assets?modelRig=rig%3Ahero&limit=1${kind}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ assets: [{ id: 'hero' }], nextCursor: null });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
