import { EMPTY_ASSET_SCOPE, resolveAssetScope, type AssetScope } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { buildCatalog, buildIndex, searchCatalog } from '../src/index.js';
import { FIXTURE } from './helpers.js';

describe('catalogue game asset scope (#2382)', () => {
  it('tags packs with artist, styles and sub-packs and filters by a resolved scope', async () => {
    const cards = await buildIndex(FIXTURE);
    const index = buildCatalog(cards, [
      { id: 'kenney-mini-dungeon', vendor: 'Kenney', styles: ['Kenney Lowpoly 3D'] },
      { id: 'kenney-tiny-dungeon', vendor: 'Kenney', subpacks: ['kenney-tiny-dungeon/tiles', 'other-pack/tiles'] },
      { id: 'synty-polygon-goblin-war-camp', vendor: 'Synty', artist: 'Synty Studios' },
    ]);
    const pack = (id: string) => index.packs.find((item) => item.id === id)!;
    // The card's own style tag plus the measured style set the pack belongs to (style-families.json).
    expect(pack('kenney-mini-dungeon')).toMatchObject({
      artist: 'kenney',
      styles: ['kenney-colormap', 'kenney-lowpoly-3d'],
      subpacks: [],
    });
    expect(pack('kenney-tiny-dungeon')).toMatchObject({
      styles: ['kenney-tiny'],
      subpacks: ['kenney-tiny-dungeon/tiles'],
    });
    expect(pack('synty-polygon-goblin-war-camp')).toMatchObject({ artist: 'synty-studios', styles: ['synty-polygon'] });

    const scope: AssetScope = {
      ...EMPTY_ASSET_SCOPE,
      include: { ...EMPTY_ASSET_SCOPE.include, artists: ['kenney'], styles: ['kenney-lowpoly-3d'] },
    };
    const resolved = resolveAssetScope(scope, index.packs);
    const packs = (query: Parameters<typeof searchCatalog>[1]) =>
      new Set(searchCatalog(index, query).map((asset) => asset.pack.id));
    expect(packs({ scope: resolved })).toEqual(new Set(['kenney-mini-dungeon']));
    expect(packs({})).toContain('synty-polygon-goblin-war-camp');
    const subpack = resolveAssetScope(
      { ...EMPTY_ASSET_SCOPE, include: { ...EMPTY_ASSET_SCOPE.include, subpacks: ['kenney-tiny-dungeon/tiles'] } },
      index.packs,
    );
    expect(searchCatalog(index, { scope: subpack }).length).toBeGreaterThan(0);
    expect(
      searchCatalog(index, { scope: subpack }).every((asset) => asset.id.startsWith('t1:kenney-tiny-dungeon/tiles/')),
    ).toBe(true);
  });
});
