import { expect, it, vi } from 'vitest';
import type { CatalogIndex } from '@ogm/asset-cards';
import { catalogueUsageCount } from '../src/catalog/usage.js';
import { catalogAssetRoutes } from '../src/catalog/assets.js';
import { createApp } from '../src/app/app.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const atlas = vi.hoisted(() => ({ card: vi.fn(), isSprite: vi.fn(), project: vi.fn() }));
vi.mock('@ogm/asset-cards', async (original) => ({
  ...(await original<typeof import('@ogm/asset-cards')>()),
  cardById: atlas.card,
  isAtlasSpriteId: atlas.isSprite,
  toCatalogAsset: atlas.project,
}));

it('counts distinct games across usable assets and excludes generated assets when requested', () => {
  const asset = (pack: string, games: string[], aiGenerated = false, uses = ['in-game']) => ({
    pack: { id: pack },
    cardType: undefined,
    aiGenerated,
    rights: { uses },
    usedIn: games.map((game) => ({ game, file: 'a', line: 1 })),
  });
  const index = {
    assets: [
      asset('one', ['a', 'a', 'b']),
      asset('two', ['b', 'c']),
      asset('two', ['generated'], true),
      asset('one', ['restricted'], false, ['vision-input']),
      { ...asset('one', ['collection']), cardType: 'collection' },
    ],
    packs: [],
  } as unknown as CatalogIndex;
  expect(catalogueUsageCount(index, new Set(['one', 'two']), false)).toBe(3);
  expect(catalogueUsageCount(index, new Set(['one', 'two']), true)).toBe(4);
  expect(catalogueUsageCount(index, new Set(['missing']), true)).toBe(0);
});

it('requires a signed-in user and validates pack usage requests', async () => {
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_used',
      email: 'used@example.test',
      displayName: 'Used',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const asset = {
    pack: { id: 'one' },
    aiGenerated: false,
    rights: { uses: ['in-game'] },
    usedIn: [{ game: 'g', file: 'a', line: 1 }],
  };
  const index = { assets: [asset], packs: [] } as unknown as CatalogIndex;
  const app = createApp(deps);
  app.route(
    '/api/catalog',
    catalogAssetRoutes(async () => index),
  );
  expect((await app.request('/api/catalog/usage?pack=one')).status).toBe(401);
  expect((await app.request('/api/catalog/usage?pack=bad%2Fpack', { headers: asUser('u_used') })).status).toBe(400);
  const response = await app.request('/api/catalog/usage?pack=one', { headers: asUser('u_used') });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ count: 1 });
});

it('includes eligible lazy atlas sprites and ignores rejected atlas cards', () => {
  atlas.isSprite.mockReturnValue(true);
  atlas.card.mockImplementation((_root, _index, id) => ({ id, status: id === 'bad' ? 'rejected' : 'active' }));
  atlas.project.mockReturnValue({
    pack: { id: 'angais-pixel-art-atlas' },
    rights: { uses: ['in-game'] },
    aiGenerated: true,
  });
  const index = {
    assets: [],
    packs: [{ id: 'angais-pixel-art-atlas' }],
    atlas: { root: 'fixture', cards: { collections: {} } },
    usedIn: new Map([
      ['good', [{ game: 'one', file: 'a', line: 1 }]],
      ['bad', [{ game: 'two', file: 'a', line: 1 }]],
    ]),
  } as unknown as CatalogIndex;
  expect(catalogueUsageCount(index, new Set(['angais-pixel-art-atlas']), true)).toBe(1);
  expect(catalogueUsageCount(index, new Set(['angais-pixel-art-atlas']), false)).toBe(0);
});
