import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { loadCatalog, searchCatalog } from '../src/index.js';
import { libraryCopy } from './helpers.js';

it('recovers compatible fields from an older card only after validating its parent rights', async () => {
  const root = libraryCopy();
  try {
    const pack = join(root, 'packs', 'kenney-mini-dungeon');
    const collectionPath = join(pack, 'collection.card.json');
    const cardPath = join(pack, 'cards', 'character-orc.card.json');
    const parent = JSON.parse(readFileSync(collectionPath, 'utf8'));
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    parent.legacy_metadata = true;
    card.legacy_metadata = true;
    parent.describe.style_family = 'pixel-art';
    card.describe.style_family = 'flat-cartoon';
    card.anim = { rig: { skin_mesh: 'Mannequin' }, clips: [{ name: 'Walk', duration_s: 1, thumb: '../unsafe.png' }] };
    card.sprite = {
      sheet: { frame_w: 16, frame_h: 16, cols: 2, rows: 1 },
      animations: [{ name: 'walk', frames: [1, 0], fps: 6, files: ['private.png'] }],
    };
    writeFileSync(collectionPath, JSON.stringify(parent));
    writeFileSync(cardPath, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    const recovered = index.assets.find((asset) => asset.id === card.id);
    expect(recovered?.rights.uses).toContain('in-game');
    expect(recovered).toMatchObject({ unindexed: true });
    expect(recovered?.style).toBe('flat-cartoon');
    expect(recovered?.previews.source).toContain('/media/source');
    expect(recovered?.mannequin).toBe(true);
    expect(recovered?.sprite).toEqual({
      sheet: { frame_w: 16, frame_h: 16, cols: 2, rows: 1 },
      animations: [{ name: 'walk', frames: [1, 0], fps: 6 }],
    });
    expect(index.recovered.has(card.id)).toBe(true);

    parent.rights.basis = [];
    writeFileSync(collectionPath, JSON.stringify(parent));
    rmSync(join(root, 'index', 'cards.index.json'));
    const unsafe = await loadCatalog(root);
    expect(unsafe.assets.some((asset) => asset.id === card.id)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('does not expose draft audio recovered from an older card in ordinary search', async () => {
  const root = libraryCopy();
  try {
    const path = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'audio';
    card.subkind = 'sfx';
    card.status = 'draft';
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    expect(index.assets.some((asset) => asset.id === card.id)).toBe(true);
    expect(searchCatalog(index, { words: 'orc' }).some((asset) => asset.id === card.id)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('retains measured font metadata when a compatible older card is recovered', async () => {
  const root = libraryCopy();
  try {
    const path = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'ui';
    card.subkind = 'font';
    card.font = { family: 'Example Font', style: 'Regular', glyph_ranges: [], formats: ['ttf'] };
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    const font = searchCatalog(index, { kind: 'font', words: 'Example Font' }).find((item) => item.id === card.id);
    expect(font?.font).toEqual(card.font);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
