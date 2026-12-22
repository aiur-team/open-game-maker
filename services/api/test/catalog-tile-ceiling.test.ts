import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

import { buildIndex, loadCatalog } from '@ogm/asset-cards';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { browsePlayback, tileImage } from '../src/catalog/browse-media.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { previewCoverage } from '../src/catalog/preview-coverage.js';
import { prewarmThumbnails } from '../src/catalog/prewarm-thumbnails.js';
import { optimizedThumbnail, TILE_MAX_BYTES } from '../src/catalog/thumbnail-cache.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

// #3443: browsing the catalogue costs a fixed small tile per asset, never the original's weight.

/** Random pixels are the worst case for every codec: a heavy original must still come back as a small tile. */
const noise = (width: number, height: number) =>
  sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();

const SPRITE = 't1:kenney-tiny-dungeon/tiles/tile-0097@1.0';
const SFX = 't1:kenney-rpg-audio/audio/book-open@1.0';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'catalog-ceiling-'));
  cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
    recursive: true,
  });
  const packs = ['kenney-tiny-dungeon', 'kenney-rpg-audio'];
  for (const id of packs) writeFileSync(join(root, 'packs', id, 'pack.json'), JSON.stringify({ license: 'CC0-1.0' }));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: packs.map((id) => ({ id, title: id })) }));
  const catalogue = await loadCatalog(root, await buildIndex(root));
  const url = (id: string, role: string) => `/api/catalog/assets/${encodeURIComponent(id)}/media/${role}`;
  const grant = (id: string, previews: Record<string, string>, sourcePath: string) => {
    const media = catalogue.recovered.get(id)!;
    Object.assign(media, { previews, sourcePath, rights: { ...media.rights, uses: ['in-game'] } });
    const asset = catalogue.assets.find((entry) => entry.id === id)!;
    asset.rights = { ...asset.rights, uses: ['in-game'] };
    asset.previews = {
      source: url(id, 'source'),
      ...Object.fromEntries(Object.keys(previews).map((r) => [r, url(id, r)])),
    };
  };
  // The sprite has no preview, only its in-game PNG source: the common case for 43k 2D cards on the host.
  const sourcePath = 'packs/kenney-tiny-dungeon/1.0/extracted/Tiles/tile_0097.png';
  mkdirSync(dirname(join(root, sourcePath)), { recursive: true });
  writeFileSync(join(root, sourcePath), await noise(1600, 1200));
  grant(SPRITE, {}, sourcePath);
  grant(
    SFX,
    { clip: 'previews/90/90f96c5be94642bf-clip.ogg' },
    'packs/kenney-rpg-audio/1.0/extracted/Audio/bookOpen.ogg',
  );
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'tile',
      email: 'tile@example.test',
      displayName: 'Tile',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  let supports = true;
  app.route(
    prefix,
    catalogRoutes({ assetsRoot: root, assets: async () => catalogue, supportsPrivateTiles: async () => supports }),
  );
  const browse = async (kinds: string[]) => {
    const page = await app.request('/api/catalog/browser', {
      method: 'POST',
      headers: { ...asUser('tile'), 'content-type': 'application/json' },
      body: JSON.stringify({ path: [], kinds, results: true }),
    });
    expect(page.status).toBe(200);
    return ((await page.json()) as { assets: { id: string; previews: Record<string, string> }[] }).assets;
  };
  return { root, catalogue, app, browse, setCapability: (value: boolean) => (supports = value) };
}

it.each([true, false])(
  'keeps a tile of a heavy original under the byte ceiling (pixel=%s)',
  async (pixel) => {
    const root = mkdtempSync(join(tmpdir(), 'catalog-ceiling-'));
    try {
      const tile = await optimizedThumbnail(root, await noise(1600, 1200), { pixel });
      expect(tile.bytes.length).toBeLessThanOrEqual(TILE_MAX_BYTES);
      expect((await sharp(tile.bytes).metadata()).format).toBe('webp');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  30_000,
);

it('tiles a 2D card that has only its source, and never sends or redirects to that source', async () => {
  const f = await fixture();
  try {
    const url = (await f.browse(['sprite'])).find(({ id }) => id === SPRITE)!.previews.thumb!;
    expect(url).toMatch(/\/media\/tile\?pixel=1$/);
    const categories = await f.app.request('/api/catalog/browser', {
      method: 'POST',
      headers: { ...asUser('tile'), 'content-type': 'application/json' },
      body: JSON.stringify({ path: [], allowed: { ids: [SPRITE], packs: [], excluded: [] } }),
    });
    expect(categories.status).toBe(200);
    const { categories: groups } = await categories.json();
    expect(groups[0].samples).toEqual([expect.objectContaining({ id: SPRITE, previews: { thumb: url } })]);
    const tile = await f.app.request(url, { headers: asUser('tile') });
    expect(tile.status).toBe(200);
    expect(tile.headers.get('content-type')).toBe('image/webp');
    expect((await tile.arrayBuffer()).byteLength).toBeLessThanOrEqual(TILE_MAX_BYTES);

    f.setCapability(false);
    const degraded = await f.app.request(url, { headers: asUser('tile') });
    expect(degraded.status).toBe(404);
    expect(degraded.headers.get('location')).toBeNull();
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('plays the short clip, not the original, when browsing sounds', async () => {
  const f = await fixture();
  try {
    const sound = (await f.browse(['sfx'])).find(({ id }) => id === SFX)!;
    expect(sound.previews.clip).toMatch(/\/media\/clip$/);
    expect(sound.previews).not.toHaveProperty('source');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('counts a tile as pre-generated only once the prewarm job has made it', async () => {
  const f = await fixture();
  try {
    const sprites = async () => (await previewCoverage(f.root, f.catalogue)).rows.find((row) => row.kind === 'sprite')!;
    const before = await sprites();
    expect(before.ready).toBe(0);
    expect(before.onView).toBeGreaterThan(0);
    expect(before.gaps['kenney-tiny-dungeon']).toBeGreaterThan(0);
    const warmed = await prewarmThumbnails(f.root, f.catalogue, { skipCacheInventory: true });
    expect(warmed.cache).toBeUndefined();
    const after = await sprites();
    expect(after.ready).toBe(before.ready + before.onView);
    expect(after.readyBytes).toBeGreaterThan(0);
    expect(after.readyBytes).toBeLessThanOrEqual(after.ready * TILE_MAX_BYTES);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it('offers a source tile only for 2D kinds, and playback only from a clip when one exists', () => {
  const source = '/media/source';
  expect(tileImage({ kind: 'sprite', previews: { source } })).toBe(source);
  expect(tileImage({ kind: 'model', previews: { source } })).toBeUndefined();
  expect(tileImage({ kind: 'model', previews: { thumb: '/media/thumb', source } })).toBe('/media/thumb');
  expect(browsePlayback({ previews: { loop: '/loop', clip: '/clip' } }, source)).toEqual({ loop: '/loop' });
  expect(browsePlayback({ previews: { clip: '/clip' } }, source)).toEqual({ clip: '/clip' });
  // No clip yet (the backfill has not reached this card): the original is the only way to hear it.
  expect(browsePlayback({ previews: {} }, source)).toEqual({ source });
  expect(browsePlayback({ previews: {} }, undefined)).toEqual({});
});
