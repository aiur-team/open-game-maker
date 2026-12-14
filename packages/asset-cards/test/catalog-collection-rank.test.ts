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
  fields: [[3, ['tiny', 'sword']]],
  collection: 1,
  status: 3,
};

describe('collection title ranking', () => {
  it('places matching collection titles ahead of unrelated item matches', () => {
    const collection = { title: 'Tiny Swords Enemy Pack', cardType: 'collection' } as CatalogAsset;
    const item = { title: 'Tiny toy sword', cardType: undefined } as CatalogAsset;
    const words = ['tiny', 'swords'];
    const normalized = ['tiny', 'sword'];
    const rank = catalogRank(collection, prepared, words, normalized, tokens);
    expect(compareCatalogRank(rank, { tier: 0, score: 100, collection: 0, status: 2 })).toBeLessThan(0);
    expect(compareCatalogRank(rank, { tier: 1, score: 1, collection: 0, status: 2 })).toBeGreaterThan(0);
    expect(catalogRank(collection, undefined, words, normalized, tokens).tier).toBe(0.5);
    expect(catalogRank(item, undefined, words, normalized, tokens).tier).toBe(0);
    expect(catalogRank(collection, prepared, ['sword'], ['sword'], tokens).tier).toBe(0);
  });
});
