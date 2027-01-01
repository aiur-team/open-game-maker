import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import {
  loadCatalog,
  loadIndex,
  openPublishedCatalog,
  searchCatalogPage,
  writeCatalogSnapshot,
  type CatalogQuery,
} from '../src/index.js';
import { FIXTURE, libraryCopy } from './helpers.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it('answers a browser search from its hits exactly as the in-memory catalogue does', async () => {
  const root = libraryCopy();
  roots.push(root);
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: readdirSync(join(FIXTURE, 'packs')).map((id) => ({ id, title: id })) }),
  );
  const started = Date.now();
  const index = await loadIndex(root);
  const catalogue = await loadCatalog(root, index);
  await writeCatalogSnapshot(root, catalogue, index, started);
  const { snapshot } = openPublishedCatalog(root)!;
  const browse = (...path: string[]) => ({ path, mode: 'results' as const });
  const queries: CatalogQuery[] = [
    { words: 'orc', browse: browse() },
    { words: 'kenney', browse: browse(), use: 'in-game' },
    { words: 'kenney', browse: browse('visual') },
    { words: 'kenney', browse: browse('visual', 'lowpoly'), kinds: ['model'] },
    { words: 'kenney', browse: browse(), packs: ['kenney-mini-dungeon'] },
    { words: 'kenney', browse: browse(), allowedIds: ['t1:kenney-mini-dungeon/character-orc@2.0'] },
    { words: 'kenney', browse: browse(), allowedPacks: ['kenney-mini-dungeon'] },
    { words: 'kenney', browse: browse(), excludedIds: ['t1:kenney-mini-dungeon/character-orc@2.0'] },
    { words: 'nothing like it', browse: browse() },
  ];
  const seen = ({ assets, matches, nextCursor, browser }: Awaited<ReturnType<typeof snapshot.search>>) => ({
    ids: assets.map(({ id }) => id),
    matches: { ...matches },
    nextCursor,
    trail: browser!.trail,
    categories: browser!.categories.map(({ id, label, count, packs }) => ({ id, label, count, packs })),
  });
  const scanned = vi.spyOn(JSON, 'parse');
  let found = 0;
  for (const query of queries) {
    let cursor: string | undefined;
    for (let page = 0; page < 3; page++) {
      const expected = searchCatalogPage(catalogue, query, 2, cursor);
      scanned.mockClear();
      expect(seen(await snapshot.search(query, 2, cursor)), JSON.stringify(query)).toEqual(seen(expected));
      // Two assets and the cursor: nothing else of what it found is parsed.
      expect(scanned.mock.calls.length).toBeLessThanOrEqual(8);
      found += expected.assets.length;
      if (!expected.nextCursor) break;
      cursor = expected.nextCursor;
    }
  }
  expect(found).toBeGreaterThan(20);
});
