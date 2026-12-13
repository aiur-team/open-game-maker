import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { catalogTaxonomy, loadCatalog, searchCatalog } from '../src/index.js';
import { taxonomyThumbnailCandidates } from '../src/taxonomy-thumbnail-selection.js';
import { taxonomyThumbnailNodeKey } from '../src/taxonomy-thumbnail-store.js';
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
    card.kind = 'sprite';
    card.image = { pixel_art: true };
    card.anim = { rig: { skin_mesh: 'Mannequin' }, clips: [{ name: 'Walk', duration_s: 1, thumb: '../unsafe.png' }] };
    card.sprite = {
      drawn_view: 'iso',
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
    expect(catalogTaxonomy(recovered!)).toMatchObject({ look: 'pixel-art', content: 'monsters', views: ['iso'] });
    const thumbnails = await taxonomyThumbnailCandidates(index);
    const candidate = thumbnails.get(taxonomyThumbnailNodeKey(['visual']))?.candidates.find(({ id }) => id === card.id);
    expect(candidate?.tags).toEqual(expect.arrayContaining(['orc', 'character', 'playful']));

    parent.rights.basis = [];
    writeFileSync(collectionPath, JSON.stringify(parent));
    rmSync(join(root, 'index', 'cards.index.json'));
    const unsafe = await loadCatalog(root);
    expect(unsafe.assets.some((asset) => asset.id === card.id)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('preserves an ambience subtype when recovering an older audio card', async () => {
  const root = libraryCopy();
  try {
    const path = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.legacy_metadata = true;
    card.kind = 'audio';
    card.subkind = 'ambience/rain';
    writeFileSync(path, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const index = await loadCatalog(root);
    const recovered = index.assets.find((asset) => asset.id === card.id)!;
    expect(catalogTaxonomy(recovered).audioKind).toBe('ambience');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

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

it('preserves a human-locked view on a recovered top-down pack card', async () => {
  const root = libraryCopy();
  try {
    const id = 'smallscaleint-2d-zombie-pack-2-top-down';
    const pack = join(root, 'packs', id);
    renameSync(join(root, 'packs', 'kenney-mini-dungeon'), pack);
    const collectionPath = join(pack, 'collection.card.json');
    const cardPath = join(pack, 'cards', 'character-orc.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8'));
    collection.id = `t1:${id}@2.0`;
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    card.id = `t1:${id}/orc@2.0`;
    card.collection = collection.id;
    card.kind = 'sprite';
    card.sprite = { drawn_view: 'iso' };
    card.legacy_metadata = true;
    card.provenance = {
      '*': { by: 'code', tool: 'smallscaleint-layout@0.1', at: '2026-12-01T00:00:00Z' },
      'sprite.drawn_view': { by: 'human', locked: true, at: '2026-12-01T00:00:00Z' },
    };
    writeFileSync(collectionPath, JSON.stringify(collection));
    writeFileSync(cardPath, JSON.stringify(card));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id }] }));
    const index = await loadCatalog(root);
    const asset = index.assets.find((entry) => entry.id === card.id)!;
    expect(catalogTaxonomy(asset).views).toEqual(['iso']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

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
