import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { loadCatalog, loadIndex, openPublishedCatalog, writeCatalogSnapshot } from '../src/index.js';
import { libraryCopy } from './helpers.js';

/* Without the measured level a preview plays as loud as its file, and the loudest song seems the best. */
it.each([
  ['a validated card', false],
  ['a recovered card', true],
])(
  'keeps the level and the loop of %s, in memory and in a snapshot',
  async (_, recovered) => {
    const root = libraryCopy();
    try {
      const pack = join(root, 'packs', 'kenney-music-loops');
      const cardPath = join(pack, 'cards', 'infinite-descent.card.json');
      const card = JSON.parse(readFileSync(cardPath, 'utf8'));
      Object.assign(card.audio, {
        loudness_lufs: -8.9,
        peak_dbfs: -0.1,
        loopable: false,
        loop_points: { start_s: 0.534, end_s: 6.2 },
      });
      if (recovered) card.legacy_metadata = true;
      writeFileSync(cardPath, JSON.stringify(card));
      writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-music-loops' }] }));

      const index = await loadCatalog(root);
      const asset = index.assets.find(({ id }) => id === card.id);
      const sound = { lufs: -8.9, peak: -0.1, loopable: false, loop: [0.534, 6.2] };
      expect(asset?.unindexed).toBe(recovered ? true : undefined);
      expect(asset?.sound).toEqual(sound);
      await writeCatalogSnapshot(root, index, await loadIndex(root), Date.now());
      expect(openPublishedCatalog(root)!.snapshot!.asset(card.id)?.sound).toEqual(sound);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  60_000,
);
