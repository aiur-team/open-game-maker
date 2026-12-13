import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ATLAS_COLLECTION_ID,
  ATLAS_GENERATION,
  atlasDatabasePath,
  buildAtlasDatabase,
  buildCatalog,
  buildIndex,
  type CatalogIndex,
  type ResolvedCard,
} from '@ogm/asset-cards';
import { expect, it, vi } from 'vitest';
import { cachedTaxonomyTree } from '../src/asset-allowlist/taxonomy-cache.js';

const revision = vi.hoisted(() => ({ value: 'families-a' }));
vi.mock('@ogm/asset-cards', async (original) => ({
  ...(await original<typeof import('@ogm/asset-cards')>()),
  styleFamiliesRevision: () => revision.value,
}));

it('invalidates taxonomy counts when the family registry changes', async () => {
  const index = { assets: [], packs: [] } as unknown as CatalogIndex;
  const first = cachedTaxonomyTree(index, { all: true });
  expect(cachedTaxonomyTree(index, { all: true })).toBe(first);
  await first;
  revision.value = 'families-b';
  const next = cachedTaxonomyTree(index, { all: true });
  expect(next).not.toBe(first);
  expect((await next)?.total).toBe(0);
});

it('invalidates taxonomy counts when only the atlas database changes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-atlas-cache-'));
  try {
    const fixture = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
    const cards = await buildIndex(fixture);
    const base = cards.collections['t1:kenney-mini-dungeon@2.0']!;
    const collection: ResolvedCard = {
      ...base,
      id: ATLAS_COLLECTION_ID,
      generation: ATLAS_GENERATION,
      resolved: { ...base.resolved, style_family: 'pixel-art', set: 'angais-pixel-art-atlas' },
    };
    cards.collections[ATLAS_COLLECTION_ID] = collection;
    cards.cards.push(collection);
    const index = buildCatalog(cards, [{ id: 'angais-pixel-art-atlas' }]);
    index.atlas = { root, cards };
    const path = atlasDatabasePath(root);
    const files = [{ path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}` as const, bytes: 1, format: 'npy' }];
    buildAtlasDatabase(path, { captions: ['potion', 'goblin'], subjects: ['potion', 'goblin'], storageFiles: files });
    const options = { allowedPacks: ['angais-pixel-art-atlas'] };
    expect((await cachedTaxonomyTree(index, options))?.total).toBe(2);
    buildAtlasDatabase(path, { captions: ['goblin'], subjects: ['goblin'], storageFiles: files });
    expect((await cachedTaxonomyTree(index, options))?.total).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);
