import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import {
  backfillTaxonomyThumbnails,
  readTaxonomyThumbnailManifest,
  TAXONOMY_THUMBNAIL_DIR,
  taxonomyThumbnailNodeKey,
  waveformCacheKey,
  WAVEFORM_BUCKETS,
} from '../src/index.js';
import { libraryCopy } from './helpers.js';

it('prefers a registered scene, falls back to a grid, and reuses or repairs the same WebPs', async () => {
  const root = libraryCopy();
  const directory = join(root, TAXONOMY_THUMBNAIL_DIR);
  const captures = join(directory, 'captures');
  const registry = join(directory, 'scenes.json');
  const manifestPath = join(directory, 'manifest.json');
  const cardPath = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
  try {
    await writeFile(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', version: '2.0' }] }),
    );
    const card = JSON.parse(await readFile(cardPath, 'utf8')) as {
      id: string;
      previews: { sheet: string };
    };
    const sheetPath = join(root, card.previews.sheet);
    await mkdir(dirname(sheetPath), { recursive: true });
    await sharp({ create: { width: 20, height: 20, channels: 3, background: '#2255cc' } })
      .webp()
      .toFile(sheetPath);
    await mkdir(captures, { recursive: true });
    await sharp({ create: { width: 160, height: 80, channels: 3, background: '#dd5522' } })
      .png()
      .toFile(join(captures, 'scene.png'));
    await writeFile(
      registry,
      JSON.stringify({ version: 1, scenes: [{ node: ['visual'], capture: 'scene.png', assetIds: [card.id] }] }),
    );
    const rootKey = taxonomyThumbnailNodeKey(['visual']);
    const first = await backfillTaxonomyThumbnails(root);
    expect(first).toMatchObject({ scenes: 1, reused: 0 });
    expect(first.grids).toBeGreaterThan(0);
    const manifest = (await readTaxonomyThumbnailManifest(root))!;
    const node = manifest.nodes[rootKey]!;
    expect(node).toMatchObject({ kind: 'scene', assetIds: [card.id] });
    for (const [digest, width] of [
      [node.digest, 256],
      [node.digest2x, 512],
    ] as const) {
      const bytes = await readFile(join(directory, `${digest}.webp`));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(digest);
      expect(bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
      expect(await sharp(bytes).metadata()).toMatchObject({ format: 'webp', width, height: width });
    }
    const previous = await stat(manifestPath);
    expect(await backfillTaxonomyThumbnails(root)).toMatchObject({ reused: first.scenes + first.grids });
    expect((await stat(manifestPath)).ino).toBe(previous.ino);

    await rm(join(directory, `${node.digest2x}.webp`));
    await backfillTaxonomyThumbnails(root);
    expect(await readTaxonomyThumbnailManifest(root)).toEqual(manifest);
    expect((await stat(join(directory, `${node.digest2x}.webp`))).size).toBeGreaterThan(0);

    await rm(join(captures, 'scene.png'));
    await backfillTaxonomyThumbnails(root);
    const grid = (await readTaxonomyThumbnailManifest(root))!.nodes[rootKey]!;
    expect(grid).toMatchObject({ kind: 'grid', assetIds: [card.id] });
    expect(grid.digest).not.toBe(node.digest);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('renders an audio node from the existing catalogue waveform cache', async () => {
  const root = libraryCopy();
  try {
    const id = 'kenney-music-loops';
    await writeFile(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id, version: '1.1' }] }));
    const source = join(root, 'packs', id, '1.1/extracted/Loops/Infinite Descent.ogg');
    await mkdir(dirname(source), { recursive: true });
    await writeFile(source, 'Synthetic source identity. The backfill reads cached peaks.');
    const cache = join(root, 'index/waveform-peaks-v1');
    await mkdir(cache, { recursive: true });
    const key = waveformCacheKey(source, await stat(source));
    await writeFile(join(cache, `${key}.json`), JSON.stringify(Array(WAVEFORM_BUCKETS).fill(0.6)));
    await backfillTaxonomyThumbnails(root);
    const manifest = (await readTaxonomyThumbnailManifest(root))!;
    expect(manifest.nodes[taxonomyThumbnailNodeKey(['audio'])]).toMatchObject({
      kind: 'grid',
      assetIds: [`t1:${id}/loops/infinite-descent@1.1`],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('fills the grid from a distinct alternate when two cards have the same preferred preview', async () => {
  const root = libraryCopy();
  const pack = 'kenney-mini-dungeon';
  try {
    await writeFile(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: pack, version: '2.0' }] }));
    await mkdir(join(root, 'previews/grids'), { recursive: true });
    for (const [name, background] of [
      ['shared', '#aa5522'],
      ['wall', '#1122aa'],
      ['orc', '#22aa55'],
    ]) {
      await sharp({ create: { width: 20, height: 20, channels: 3, background } })
        .png()
        .toFile(join(root, `previews/grids/${name}.png`));
    }
    const expected = [];
    for (const [cardName, preview] of [
      ['wall', 'wall'],
      ['character-orc', 'orc'],
    ]) {
      const path = join(root, 'packs', pack, 'cards', `${cardName}.card.json`);
      const card = JSON.parse(await readFile(path, 'utf8'));
      card.previews = { thumb: 'previews/grids/shared.png', sheet: `previews/grids/${preview}.png` };
      await writeFile(path, JSON.stringify(card));
      expected.push(card.id);
    }
    await backfillTaxonomyThumbnails(root);
    const manifest = (await readTaxonomyThumbnailManifest(root))!;
    expect(manifest.nodes[taxonomyThumbnailNodeKey(['visual'])]?.assetIds.sort()).toEqual(expected.sort());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
