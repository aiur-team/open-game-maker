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

it('selects the same representative ids as the browser for every visual and animation group', async () => {
  const root = libraryCopy();
  try {
    const packs = readdirSync(join(FIXTURE, 'packs')).map((id) => ({ id, title: id }));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs }));
    const cards = await loadIndex(root);
    const catalogue = await loadCatalog(root, cards);
    await writeCatalogSnapshot(root, catalogue, cards, Date.now());
    const published = openPublishedCatalog(root)!;
    const groups = await browserThumbnailGroups(published);
    expect(groups.length).toBeGreaterThan(0);
    const paths: string[][] = [[]];
    const seen: string[] = [];
    for (const path of paths) {
      const page = await published.snapshot.search({ browse: { path, mode: 'categories' } }, 4);
      for (const category of page.browser?.categories ?? []) {
        const child = [...path, category.id];
        if (!['visual', 'animation'].includes(child[0]!)) continue;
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
