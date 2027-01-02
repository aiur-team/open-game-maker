import { readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { refreshCatalogSnapshot, searchCatalogue } from '../src/catalog-snapshot.js';
import { FIXTURE, libraryCopy } from './helpers.js';

/** Runs once, in the moment between a search's look at its snapshot and its look at the library. */
const between = vi.hoisted(() => ({ run: undefined as (() => Promise<void>) | undefined }));
vi.mock('../src/id-index.js', async (original) => {
  const real = await original<typeof import('../src/id-index.js')>();
  return {
    ...real,
    indexStampsCurrent: async (root: string) => {
      const run = between.run;
      between.run = undefined;
      await run?.();
      return real.indexStampsCurrent(root);
    },
  };
});

it('finds a new card whose rebuild replaces the snapshot during the search (#5349)', async () => {
  const root = libraryCopy();
  const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
  try {
    const packs = readdirSync(join(FIXTURE, 'packs')).map((id) => ({ id, title: id }));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs }));
    await refreshCatalogSnapshot(root, Date.now());
    const cards = join(root, 'packs', 'kenney-mini-dungeon', 'cards');
    const ogre = join(cards, 'character-ogre.card.json');
    writeFileSync(
      ogre,
      readFileSync(join(cards, 'character-orc.card.json'), 'utf8')
        .replace('"title": "Orc"', '"title": "Ogre"')
        .replaceAll('character-orc@', 'character-ogre@'),
    );
    /* A file this new counts as changed after the index, and the search would start one more rebuild. */
    utimesSync(ogre, new Date(0), new Date(0));
    between.run = () => refreshCatalogSnapshot(root, Date.now());
    const hits = await searchCatalogue(root, { words: 'ogre' }, 1);
    expect(between.run).toBeUndefined();
    expect(hits[0]?.asset.title).toBe('Ogre');
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});
