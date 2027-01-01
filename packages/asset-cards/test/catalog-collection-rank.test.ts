import { describe, expect, it } from 'vitest';

import type { CatalogAsset } from '../src/catalog.js';
import { catalogRank, compareCatalogRank } from '../src/catalog-ranking.js';
import type { PreparedSearchRank } from '../src/search.js';

const tokens = (value: string) =>
  value
    .toLowerCase()
    .split(/\W+/)
    .filter(Boolean)
    .map((word) => (word.endsWith('s') ? word.slice(0, -1) : word));
const prepared: PreparedSearchRank = {
  tier: 0,
  names: new Set(),
  fields: [[3, ' tiny sword ']],
  collection: 1,
  status: 3,
};

describe('collection title ranking', () => {
  it('places matching collection titles ahead of unrelated item matches', () => {
    const collection = {
      title: 'Tiny Swords Enemy Pack',
      cardType: 'collection',
      pack: { id: 'p' },
      previews: {},
    } as CatalogAsset;
    const item = { title: 'Tiny toy sword', cardType: undefined, pack: { id: 'p' }, previews: {} } as CatalogAsset;
    const words = ['tiny', 'swords'];
    const normalized = ['tiny', 'sword'];
    const rank = catalogRank(collection, prepared, words, normalized, tokens);
    expect(compareCatalogRank(rank, { tier: 0, score: 100, picture: 1, collection: 0, status: 2 })).toBeLessThan(0);
    expect(compareCatalogRank(rank, { tier: 1, score: 1, picture: 1, collection: 0, status: 2 })).toBeGreaterThan(0);
    expect(catalogRank(collection, undefined, words, normalized, tokens).tier).toBe(0.5);
    expect(catalogRank(item, undefined, words, normalized, tokens).tier).toBe(0);
    expect(catalogRank(collection, prepared, ['sword'], ['sword'], tokens).tier).toBe(0);
  });
});

describe('what a search puts first', () => {
  const item = (title: string, pack: string, thumb?: string) =>
    ({ title, kind: 'model', pack: { id: pack }, previews: { thumb } }) as unknown as CatalogAsset;
  const card = (title: string, rest: string): PreparedSearchRank => ({
    tier: 0,
    names: new Set(),
    fields: [
      [3, ` ${title} `],
      [1, ` ${rest} `],
    ],
    collection: 0,
    status: 2,
  });
  const rank = (asset: CatalogAsset, prepared: PreparedSearchRank, word: string) =>
    catalogRank(asset, prepared, [word], [word], tokens);

  it('finds swords before archers of a pack that is called Small Swords', () => {
    const sword = rank(item('SM Sword 01', 'village'), card('sm sword 01', 'sword'), 'sword');
    const archerCard = card('archer blue', 'tiny sword tiny sword archer');
    archerCard.tier = 1;
    archerCard.names = new Set(['archer', 'tiny', 'sword']);
    const archer = rank(item('Archer Blue', 'small-swords', '/a'), archerCard, 'sword');
    const hilt = rank(item('Hilt', 'village'), card('hilt', 'sword'), 'sword');
    expect([archer, hilt, sword].sort(compareCatalogRank)).toEqual([sword, hilt, archer]);
  });

  it('finds trees before parts and explosions of trees, and those with a picture first', () => {
    const files = 'tree tree tree tree tree';
    const bare = rank(item('SM Fir Tree 01a', 'echoes'), card('sm fir tree 01 a', files), 'tree');
    const shown = rank(item('Oak Tree 2', 'nature', '/t'), card('oak tree 2', 'tree'), 'tree');
    const part = rank(item('Tree 1 Trunk', 'ruins', '/t'), card('tree 1 trunk', files), 'tree');
    expect([part, bare, shown].sort(compareCatalogRank)).toEqual([shown, bare, part]);
  });
});
