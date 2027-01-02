import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, loadCatalog, openPublishedCatalog, writeCatalogSnapshot, writeIndex } from '@ogm/asset-cards';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix, type StyleFamilyApi } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const LIBRARY = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const PACK = 'kenney-mini-dungeon';
const KNIGHT = fileURLToPath(new URL('../../../apps/site/public/factory/assets/px-knight.png', import.meta.url));
const ORC = 'packs/kenney-mini-dungeon/cards/character-orc.card.json';

/** The pack's tile in New Game after a fresh index build, with the given changes to its card. */
async function packTile(change: (pack: Record<string, unknown>) => void, pictures: string[], drawn: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), 'pack-tile-'));
  cpSync(LIBRARY, root, { recursive: true });
  const path = join(root, 'packs', PACK, 'collection.card.json');
  const pack = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  change(pack);
  writeFileSync(path, JSON.stringify(pack));
  for (const file of pictures) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    await sharp({ create: { width: 64, height: 64, channels: 4, background: '#ab1823' } })
      .png()
      .toFile(join(root, file));
  }
  for (const file of drawn) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(KNIGHT, join(root, file));
  }
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: PACK, title: 'Dungeon' }] }));
  const index = await buildIndex(root);
  await writeIndex(root, index);
  await writeCatalogSnapshot(root, await loadCatalog(root, index), index, Date.now());
  const deps = makeDeps();
  const maker = { kind: 'user', platformRole: 'none', capability: 'creator' } as const;
  installUsers(deps, [{ ...maker, userId: 'kit', email: 'kit@example.test', displayName: 'Kit' }]);
  const app = createApp(deps);
  const assets = async () => openPublishedCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root, assets, supportsPrivateTiles: async () => true }));
  const response = await app.request(`${prefix}/style-families`, { headers: asUser('kit') });
  const families = (await response.json()) as StyleFamilyApi[];
  const url = families.flatMap((family) => family.packs).find(({ id }) => id === PACK)!.thumbnailUrl;
  return {
    url,
    open: (address: string, signedIn = true) => app.request(address, signedIn ? { headers: asUser('kit') } : {}),
    done: () => rmSync(root, { recursive: true }),
  };
}

const own = `${prefix}/assets/${encodeURIComponent(`t1:${PACK}@2.0`)}/media/tile`;

it("shows a pack's own preview to a signed-in person only, straight after an index build", async () => {
  const tile = await packTile(
    (pack) => (pack.previews = { thumb: `packs/${PACK}/icon.png` }),
    [`packs/${PACK}/icon.png`],
  );
  try {
    expect(tile.url).toBe(own);
    const shown = await tile.open(own);
    expect([shown.status, shown.headers.get('content-type')]).toEqual([200, 'image/webp']);
    expect((await tile.open(own, false)).status).toBe(401);
  } finally {
    tile.done();
  }
});

it('shows one of its assets when the pack has no picture of its own, and nothing when none has', async () => {
  const thumb = (JSON.parse(readFileSync(join(LIBRARY, ORC), 'utf8')) as { previews: { thumb: string } }).previews
    .thumb;
  const bare = (pack: Record<string, unknown>) => void delete pack.previews;
  const [drawn, empty] = [await packTile(bare, [thumb]), await packTile(bare, [])];
  try {
    expect(drawn.url).toContain('character-orc');
    expect((await drawn.open(drawn.url!)).status).toBe(200);
    expect(empty.url).toBeNull();
  } finally {
    drawn.done();
    empty.done();
  }
});

it('takes a picture of an asset when the own one of the pack is almost one colour', async () => {
  const thumb = (JSON.parse(readFileSync(join(LIBRARY, ORC), 'utf8')) as { previews: { thumb: string } }).previews
    .thumb;
  const icon = `packs/${PACK}/icon.png`;
  const change = (pack: Record<string, unknown>) => void (pack.previews = { thumb: icon });
  const better = await packTile(change, [icon], [thumb]);
  const good = await packTile(change, [], [icon, thumb]);
  const none = await packTile(change, [icon, thumb]);
  try {
    expect(better.url).toContain('character-orc');
    expect([good.url, none.url]).toEqual([own, own]);
  } finally {
    for (const { done } of [better, good, none]) done();
  }
});

it('offers and serves no picture of a pack that grants no use', async () => {
  const tile = await packTile(
    (pack) => {
      pack.previews = { thumb: `packs/${PACK}/icon.png` };
      const rights = pack.rights as { basis: object[] };
      pack.rights = { ...rights, uses: [], basis: rights.basis.map((basis) => ({ ...basis, uses: [] })) };
    },
    [`packs/${PACK}/icon.png`],
  );
  try {
    expect(tile.url).toBeNull();
    expect((await tile.open(own)).status).toBe(404);
  } finally {
    tile.done();
  }
});
