import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

const observed = vi.hoisted(() => ({ calls: [] as { limit: number; allowed?: number[]; excluded?: number[] }[] }));
vi.mock('../src/atlas.js', async (original) => {
  const actual = await original<typeof import('../src/atlas.js')>();
  return {
    ...actual,
    searchAtlasPage: (...args: Parameters<typeof actual.searchAtlasPage>) => {
      observed.calls.push({ limit: args[4], allowed: args[7], excluded: args[8] });
      return actual.searchAtlasPage(...args);
    },
  };
});

import {
  ATLAS_COLLECTION_ID,
  ATLAS_GENERATION,
  ATLAS_PACK,
  atlasCardById,
  atlasDatabasePath,
  buildAtlasDatabase,
  buildCatalog,
  buildIndex,
  catalogTaxonomyPage,
  catalogTaxonomyTree,
  searchCatalogPage,
} from '../src/index.js';
import { FIXTURE } from './helpers.js';
import { browserViews } from '../src/catalog-browser.js';
import { toCatalogAsset } from '../src/catalog.js';

it('bounds atlas subject filters to a page while preserving content and cursors', async () => {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-atlas-pages-'));
  try {
    const cards = await buildIndex(FIXTURE);
    const base = cards.collections['t1:kenney-mini-dungeon@2.0']!;
    const collection = {
      ...base,
      id: ATLAS_COLLECTION_ID,
      generation: ATLAS_GENERATION,
      collection_info: { ...base.collection_info!, vendor: 'angais', version: '1.4m', counts: { 'sprite/item': 300 } },
      resolved: {
        ...base.resolved,
        style_family: 'isometric-2d' as const,
        pov_fit: ['iso' as const],
        set: 'angais-pixel-art-atlas',
      },
    };
    cards.collections[ATLAS_COLLECTION_ID] = collection;
    cards.cards.push(collection);
    const subjects = Array.from({ length: 300 }, (_, index) => (index % 2 ? 'goblin' : 'potion'));
    buildAtlasDatabase(atlasDatabasePath(root), {
      captions: subjects.map((subject) => `${subject} icon`),
      subjects,
      storageFiles: [{ path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}`, bytes: 1, format: 'npy' }],
    });
    const catalogue = buildCatalog(cards, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards };
    const exemplar = toCatalogAsset(collection, 'sprite', { id: ATLAS_PACK, title: 'Atlas' }, collection);
    expect(browserViews(exemplar)).toEqual([]);
    const browse = { path: ['visual', 'pixel'] };
    expect(searchCatalogPage(catalogue, { packs: [ATLAS_PACK], browse }, 10).assets.length).toBeGreaterThan(0);
    expect(
      searchCatalogPage(catalogue, { packs: [ATLAS_PACK], browse: { ...browse, view: 'iso' } }, 10).assets,
    ).toEqual([]);
    catalogue.usedIn = new Map([
      ['t1:angais-pixel-art-atlas/sprites/1@1.4m', [{ game: 'sample', file: 'scene.ts', line: 4 }]],
    ]);
    const branch = {
      type: 'visual' as const,
      look: 'pixel-art',
      family: 'angais-pixel-art-atlas',
      content: 'monsters',
      pack: 'angais-pixel-art-atlas',
    };
    observed.calls.length = 0;
    const options = { allowedPacks: [branch.pack] };
    const first = await catalogTaxonomyPage(catalogue, options, branch, 2);
    const next = await catalogTaxonomyPage(catalogue, options, branch, 2, first.nextCursor!);
    expect([...first.assets, ...next.assets].map((asset) => asset.id)).toEqual(
      [1, 3, 5, 7].map((id) => `t1:angais-pixel-art-atlas/sprites/${id}@1.4m`),
    );
    expect(first.assets[0]?.usedIn).toEqual([{ game: 'sample', file: 'scene.ts', line: 4 }]);
    expect(observed.calls.length).toBeGreaterThan(0);
    expect(observed.calls.every((call) => !call.allowed || call.allowed.length <= call.limit)).toBe(true);
    observed.calls.length = 0;
    const items = await catalogTaxonomyPage(catalogue, options, { ...branch, content: 'items' }, 2);
    const moreItems = await catalogTaxonomyPage(
      catalogue,
      options,
      { ...branch, content: 'items' },
      2,
      items.nextCursor!,
    );
    expect([...items.assets, ...moreItems.assets].map((asset) => asset.id)).toEqual(
      [0, 2, 4, 6].map((id) => `t1:angais-pixel-art-atlas/sprites/${id}@1.4m`),
    );
    expect(observed.calls.length).toBeGreaterThan(0);
    expect(observed.calls.every((call) => !call.excluded?.length)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);

it('keeps ordinary and materialized atlas assets browsable without the optional database', async () => {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-atlas-missing-'));
  try {
    const cards = await buildIndex(FIXTURE);
    const pack = 'kenney-mini-dungeon';
    const base = cards.collections[`t1:${pack}@2.0`]!;
    const collection = {
      ...base,
      id: ATLAS_COLLECTION_ID,
      generation: ATLAS_GENERATION,
      resolved: { ...base.resolved, style_family: 'pixel-art' as const, set: ATLAS_PACK },
    };
    cards.collections[ATLAS_COLLECTION_ID] = collection;
    buildAtlasDatabase(atlasDatabasePath(root), {
      captions: ['potion icon'],
      subjects: ['potion'],
      storageFiles: [{ path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}`, bytes: 1, format: 'npy' }],
    });
    const id = `t1:${ATLAS_PACK}/sprites/0@1.4m`;
    cards.cards.push(atlasCardById(root, cards, id)!);
    const catalogue = buildCatalog(cards, [{ id: pack }, { id: ATLAS_PACK }]);
    catalogue.atlas = { root, cards };
    rmSync(atlasDatabasePath(root));

    const options = { all: true };
    const tree = await catalogTaxonomyTree(catalogue, options);
    expect(tree.total).toBeGreaterThan(1);
    const page = await catalogTaxonomyPage(catalogue, options, { type: 'visual', pack: ATLAS_PACK }, 2);
    expect(page.assets.map((asset) => asset.id)).toEqual([id]);
    expect(page.nextCursor).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
