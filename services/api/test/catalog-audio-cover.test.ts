import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildIndex,
  loadCatalog,
  openPublishedCatalog,
  writeCatalogSnapshot,
  type CatalogAsset,
} from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogAssetRoutes } from '../src/catalog/assets.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const library = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const pack = 'kenney-music-loops';
const albumId = `t1:${pack}@1.1`;

it.each([false, true])(
  'gives tracks their album cover, never the pack’s waveform sheet (SQLite: %s)',
  async (saved) => {
    const root = mkdtempSync(join(tmpdir(), 'catalog-audio-cover-'));
    try {
      cpSync(library, root, { recursive: true });
      writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: pack, title: 'Music loops' }] }));
      const index = await buildIndex(root);
      const album = async (previews: CatalogAsset['previews']) => {
        const catalogue = await loadCatalog(root, index);
        catalogue.assets.find(({ id }) => id === albumId)!.previews = previews;
        if (saved) await writeCatalogSnapshot(root, catalogue, index, Date.now());
        const source = saved ? openPublishedCatalog(root)! : catalogue;
        const deps = makeDeps();
        installUsers(deps, [
          {
            kind: 'user',
            userId: 'cover',
            email: 'cover@example.test',
            displayName: 'Cover',
            platformRole: 'none',
            capability: 'creator',
          },
        ]);
        const app = createApp(deps);
        app.route(
          '/api/catalog',
          catalogAssetRoutes(async () => source),
        );
        const response = await app.request('/api/catalog/browser', {
          method: 'POST',
          headers: { ...asUser('cover'), 'content-type': 'application/json' },
          body: JSON.stringify({ path: ['audio', 'music'], packs: [pack], results: true, limit: 2 }),
        });
        const page = (await response.json()) as { packs: object; assets: { previews: { thumb?: string } }[] };
        return { covers: page.assets.map(({ previews }) => previews.thumb), counts: page.packs };
      };
      expect(await album({ sheet: 'sheet.webp', clip: 'medley.ogg' })).toEqual({ covers: [undefined], counts: {} });
      const cover = `/api/catalog/assets/${encodeURIComponent(albumId)}/media/tile?pixel=1`;
      expect(await album({ sheet: 'sheet.webp', thumb: 'cover.webp' })).toEqual({ covers: [cover], counts: {} });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  30_000,
);
