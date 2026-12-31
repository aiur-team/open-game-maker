import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import {
  browserThumbnailGroups,
  loadCatalog,
  loadIndex,
  openPublishedCatalog,
  writeCatalogSnapshot,
} from '../src/index.js';
import { FIXTURE, libraryCopy } from './helpers.js';

it('selects the same representative ids as the browser for every visual, animation and effect group', async () => {
  const root = libraryCopy();
  try {
    const packs = readdirSync(join(FIXTURE, 'packs')).map((id) => ({ id, title: id }));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs }));
    const cards = await loadIndex(root);
    const catalogue = await loadCatalog(root, cards);
    const model = catalogue.assets.find((asset) => asset.kind === 'model' && asset.cardType !== 'collection')!;
    const originalPack = catalogue.packs.find((pack) => pack.id === model.pack.id)!;
    const mixed = { ...model.pack, id: 'mixed-look-pack', title: 'Mixed look' };
    const lowPoly = { ...model.pack, id: 'low-poly-only-pack', title: 'Low poly only' };
    const effects = { ...model.pack, id: 'nerijs-pvfx-foundry', title: 'Effects' };
    catalogue.packs.push(...[mixed, lowPoly, effects].map((pack) => ({ ...originalPack, ...pack })));
    const seed = { ...model, pack: mixed, type: 'character', previews: { thumb: '/preview' } };
    // Aliased rows before and after the canonical row must retain their browse ordering.
    catalogue.assets.push(
      { ...seed, id: 'mixed-lowpoly-first', style: 'chunky-low-poly' },
      { ...seed, id: 'mixed-hd-character', style: 'photoreal' },
      { ...seed, id: 'mixed-lowpoly-last', style: 'chunky-low-poly' },
      { ...seed, pack: lowPoly, id: 'lowpoly-only-character', style: 'chunky-low-poly' },
      { ...seed, pack: effects, id: 'boom', title: 'Explosion', kind: 'effect', style: 'pixel-art' },
    );
    await writeCatalogSnapshot(root, catalogue, cards, Date.now());
    const published = openPublishedCatalog(root)!;
    const groups = await browserThumbnailGroups(published);
    expect(groups.length).toBeGreaterThan(0);
    const mixedHd = groups.find(({ path }) => path.join('/') === 'visual/hd/mixed-look-pack/characters');
    expect(mixedHd?.samples.map(({ id }) => id)).toEqual([
      'mixed-lowpoly-first',
      'mixed-hd-character',
      'mixed-lowpoly-last',
    ]);
    expect(groups.some(({ path }) => path.join('/').startsWith('visual/hd/low-poly-only-pack'))).toBe(false);
    expect(groups.map(({ path }) => path.join('/'))).toContain('vfx/explosions/pixel/nerijs-pvfx-foundry');
    const paths: string[][] = [[]];
    const seen: string[] = [];
    for (const path of paths) {
      const page = await published.snapshot.search({ browse: { path, mode: 'categories' } }, 4);
      for (const category of page.browser?.categories ?? []) {
        const child = [...path, category.id];
        if (!['visual', 'animation', 'vfx'].includes(child[0]!)) continue;
        const group = groups.find(({ path }) => JSON.stringify(path) === JSON.stringify(child));
        expect(group?.samples.map(({ id }) => id)).toEqual(category.samples.map(({ id }) => id));
        expect(group?.packs.length).toBeGreaterThan(0);
        seen.push(JSON.stringify(child));
        if (child.length < 4) paths.push(child);
      }
    }
    expect(groups.map(({ path }) => JSON.stringify(path)).sort()).toEqual(seen.sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
