import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { catalogBrowserPath } from '../src/catalog-browser.js';
import { catalogTaxonomy, loadCatalog } from '../src/index.js';
import { libraryCopy } from './helpers.js';

it.each(['smallscaleint-2d-desert-fantasy-tileset', 'limezu-modern-interiors'])(
  'recovers %s without losing per-sheet evidence or human-authored views',
  async (id) => {
    const root = libraryCopy();
    try {
      const pack = join(root, 'packs', id);
      renameSync(join(root, 'packs', 'kenney-mini-dungeon'), pack);
      const collectionPath = join(pack, 'collection.card.json');
      const cardPath = join(pack, 'cards', 'character-orc.card.json');
      const collection = JSON.parse(readFileSync(collectionPath, 'utf8'));
      const card = JSON.parse(readFileSync(cardPath, 'utf8'));
      collection.id = `t1:${id}@2.0`;
      card.id = `t1:${id}/subject@2.0`;
      card.collection = collection.id;
      card.kind = 'sprite';
      card.subkind = 'tile';
      card.sprite = { drawn_view: 'none' };
      card.legacy_metadata = true;
      card.describe = {};
      card.source.files[0].path = 'Environment/Sprites/Chest A1_E.png';
      card.provenance = id.startsWith('smallscaleint')
        ? { '*': { by: 'code', tool: 'smallscaleint-layout@0.1' } }
        : { '*': { by: 'human', tool: 'limezu-source-cards@0.1' } };
      writeFileSync(collectionPath, JSON.stringify(collection));
      writeFileSync(cardPath, JSON.stringify(card));
      writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id }] }));
      const catalogue = await loadCatalog(root);
      const asset = catalogue.assets.find((entry) => entry.id === card.id)!;
      expect(asset.unindexed).toBe(true);
      if (id.startsWith('smallscaleint')) {
        expect(catalogTaxonomy(asset).content).toBe('items');
        expect(catalogBrowserPath(asset).at(-1)?.id).toBe('items');
      } else {
        expect(catalogTaxonomy(asset).views).toEqual([]);
        card.provenance['*'].by = 'code';
        writeFileSync(cardPath, JSON.stringify(card));
        rmSync(join(root, 'index', 'cards.index.json'), { force: true });
        const refreshed = await loadCatalog(root);
        expect(catalogTaxonomy(refreshed.assets.find((entry) => entry.id === card.id)!).views).toEqual(['topdown']);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  60_000,
);
