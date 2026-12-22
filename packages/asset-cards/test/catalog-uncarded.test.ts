import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import { loadCatalog, searchCatalogPage } from '../src/index.js';
import { FIXTURE } from './helpers.js';

it('indexes uncarded pack files using the manifest rights without following symlinks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-uncarded-'));
  try {
    const pack = join(root, 'packs', 'sample-music');
    const extracted = join(pack, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'castle theme.ogg'), 'audio');
    writeFileSync(join(extracted, 'second theme.ogg'), 'audio');
    writeFileSync(join(extracted, 'license.txt'), 'not an asset');
    symlinkSync(join(extracted, 'castle theme.ogg'), join(extracted, 'alias.ogg'));
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        source: { label: 'Test', url: 'https://example.test/vendor-pack' },
        versions: {
          v1: {
            source: { official: 'https://example.test/sample-music?token=not-a-secret#download' },
            usage_rights: {
              uses: ['in-game', 'style-reference'],
              audience: 'public',
              redistribution: 'in-build',
              attribution: 'Composer',
            },
          },
        },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [
          { id: 'sample-music', title: 'Sample Music', vendor: 'Test', version: 'v1', category: null, card: null },
        ],
      }),
    );
    const index = await loadCatalog(root);
    const page = searchCatalogPage(index, { kind: 'music', use: 'in-game' }, 10);
    expect(page.assets).toHaveLength(2);
    const castle = page.assets.find((asset) => asset.title === 'castle theme')!;
    expect(castle).toMatchObject({
      title: 'castle theme',
      unindexed: true,
      rights: { uses: ['in-game', 'style-reference'], attribution: 'Composer' },
    });
    expect(page.assets[0]!.pack).toBe(page.assets[1]!.pack);
    expect(page.assets[1]!.pack.storeUrl).toBe('https://example.test/sample-music');
    expect(index.packs[0]!.counts.music).toBe(2);
    expect(index.packs[0]!.storeUrl).toBe('https://example.test/sample-music');
    expect(index.recovered.get(castle.id)?.sourcePath).toContain('castle theme.ogg');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('uses root pack rights and a labelled vendor URL when version metadata omits them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-root-rights-'));
  try {
    const pack = join(root, 'packs', 'root-rights');
    const extracted = join(pack, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'theme.ogg'), 'audio');
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        source: { label: 'Vendor', url: 'https://example.test/vendor-pack?token=ignored' },
        usage_rights: { uses: ['in-game'], audience: 'public', redistribution: 'in-build', attribution: 'Composer' },
        versions: { v1: { format: 'loose' } },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'root-rights', title: 'Root Rights', vendor: 'Vendor', version: 'v1' }] }),
    );
    const index = await loadCatalog(root);
    expect(index.assets[0]!.rights).toMatchObject({ uses: ['in-game'], attribution: 'Composer' });
    expect(index.packs[0]!.storeUrl).toBe('https://example.test/vendor-pack');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('uses collection rights when a pack has a collection card but no asset cards', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-collection-only-'));
  try {
    const pack = join(root, 'packs', 'sample-music');
    const extracted = join(pack, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'theme.ogg'), 'audio');
    const collection = JSON.parse(
      readFileSync(join(FIXTURE, 'packs/kenney-mini-dungeon/collection.card.json'), 'utf8'),
    );
    collection.id = 't1:sample-music@v1';
    writeFileSync(join(pack, 'collection.card.json'), JSON.stringify(collection));
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        versions: { v1: { usage_rights: { uses: ['style-reference'], audience: 'private', redistribution: 'none' } } },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [
          {
            id: 'sample-music',
            title: 'Sample Music',
            version: 'v1',
            card: 'packs/sample-music/collection.card.json',
            asset_cards: 0,
          },
        ],
      }),
    );
    const index = await loadCatalog(root);
    const file = index.assets.find((asset) => asset.id.includes('/file-'))!;
    expect(file.rights).toMatchObject({
      uses: ['style-reference'],
      audience: 'private',
      redistribution: 'none',
    });
    expect(file.previews.source).toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('counts the supported file kinds in an uncarded pack', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-kinds-'));
  try {
    const pack = join(root, 'packs', 'demo');
    const extracted = join(pack, 'v1', 'extracted');
    const files = [
      'knight.png',
      'hero-spritesheet.png',
      'knight.glb',
      'animations/walk.glb',
      'maps/castle.png',
      'terrain-tile.png',
      'vfx/explosion.png',
      'music/theme.ogg',
      'sfx/crash.wav',
      'voice/hello.wav',
      'ui/icon.png',
    ];
    for (const file of files) {
      const path = join(extracted, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'fixture');
    }
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        versions: { v1: { usage_rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build' } } },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'demo', title: 'Demo', version: 'v1', card: null }] }),
    );
    const index = await loadCatalog(root);
    expect(index.packs[0]!.counts).toEqual({
      sprite: 1,
      sheet: 1,
      model: 1,
      animation: 1,
      map: 1,
      tile: 1,
      effect: 1,
      music: 1,
      sfx: 1,
      voice: 1,
      'ui-kit': 1,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('does not expose an original image as a thumbnail when its rights are reference-only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-reference-image-'));
  try {
    const pack = join(root, 'packs', 'reference');
    const extracted = join(pack, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'image.png'), 'private image');
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        versions: {
          v1: {
            usage_rights: {
              uses: ['style-reference'],
              audience: 'private',
              redistribution: 'none',
            },
          },
        },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'reference', version: 'v1', card: null }] }),
    );
    const index = await loadCatalog(root);
    expect(index.assets).toHaveLength(1);
    expect(index.assets[0]!.previews).not.toHaveProperty('thumb');
    expect(index.recovered.get(index.assets[0]!.id)?.previews).not.toHaveProperty('thumb');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('finds unclaimed files in a partially carded pack without exposing owned directories', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-partial-'));
  try {
    const pack = join(root, 'packs', 'kenney-mini-dungeon');
    const cards = join(pack, 'cards');
    const extracted = join(pack, '2.0', 'extracted');
    mkdirSync(cards, { recursive: true });
    const collection = JSON.parse(
      readFileSync(join(FIXTURE, 'packs/kenney-mini-dungeon/collection.card.json'), 'utf8'),
    );
    collection.collection_info.counts = { model: 1 };
    collection.describe.style_family = 'pixel-art';
    writeFileSync(join(pack, 'collection.card.json'), JSON.stringify(collection));
    copyFileSync(
      join(FIXTURE, 'packs/kenney-mini-dungeon/cards/character-orc.card.json'),
      join(cards, 'character-orc.card.json'),
    );
    const model = join(extracted, 'Models', 'GLB format');
    mkdirSync(model, { recursive: true });
    mkdirSync(join(extracted, 'Models', 'Textures'), { recursive: true });
    mkdirSync(join(extracted, 'other', 'deep-space'), { recursive: true });
    writeFileSync(join(model, 'character-orc.glb'), 'model');
    writeFileSync(join(model, 'possibly-owned.png'), 'private companion');
    writeFileSync(join(extracted, 'Models', 'Textures', 'companion.png'), 'private companion');
    writeFileSync(join(extracted, 'other', 'deep-space', 'lantern.png'), 'unclaimed image');
    writeFileSync(join(extracted, 'other', 'extra.glb'), 'unclaimed model');
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        versions: {
          '2.0': {
            usage_rights: {
              uses: ['in-game'],
              audience: 'private',
              redistribution: 'in-build',
            },
          },
        },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [
          {
            id: 'kenney-mini-dungeon',
            version: '2.0',
            card: 'packs/kenney-mini-dungeon/collection.card.json',
            asset_cards: 1,
          },
        ],
      }),
    );
    const index = await loadCatalog(root);
    expect(index.assets.some((asset) => asset.title === 'lantern')).toBe(true);
    // Recovered assets follow curated pack classifications even with an old collection tag.
    expect(
      searchCatalogPage(index, { words: 'deep space', style: 'chunky-low-poly' }, 10).assets.some(
        (asset) => asset.title === 'lantern',
      ),
    ).toBe(true);
    expect(
      searchCatalogPage(index, { words: 'deep space', style: 'pixel-art' }, 10).assets.some(
        (asset) => asset.title === 'lantern',
      ),
    ).toBe(false);
    expect(index.packs.find((entry) => entry.id === 'kenney-mini-dungeon')!.counts.model).toBe(2);
    expect(index.assets.some((asset) => asset.title === 'possibly owned')).toBe(false);
    expect(index.assets.some((asset) => asset.title === 'companion')).toBe(false);
    expect(index.assets.filter((asset) => asset.id.includes('character-orc'))).toHaveLength(1);

    const duplicate = join(extracted, 'duplicate', 'Models', 'GLB format');
    mkdirSync(duplicate, { recursive: true });
    writeFileSync(join(duplicate, 'character-orc.glb'), 'ambiguous model');
    const ambiguous = await loadCatalog(root);
    expect(ambiguous.assets.some((asset) => asset.title === 'lantern')).toBe(false);
    rmSync(join(extracted, 'duplicate'), { recursive: true });

    writeFileSync(join(cards, 'unreadable.card.json'), '{');
    const unsafe = await loadCatalog(root);
    expect(unsafe.assets.some((asset) => asset.title === 'lantern')).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
