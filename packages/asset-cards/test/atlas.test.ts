import { lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

import {
  CatalogCursorExpired,
  ATLAS_COLLECTION_ID,
  ATLAS_GENERATION,
  atlasCardById,
  atlasDatabasePath,
  atlasExtractedRoot,
  buildAtlasDatabase,
  buildCatalog,
  buildIndex,
  catalogTaxonomyPage,
  catalogTaxonomyTree,
  existingAtlasIds,
  materializeAtlasSprite,
  readAtlasRgba,
  searchAtlas,
  searchCatalogPage,
  type CardIndex,
  type ResolvedCard,
} from '../src/index.js';
import { FIXTURE } from './helpers.js';
import { countAtlasMatches, warmAtlasCounts } from '../src/atlas-counts.js';

function npy(descr: string, shape: number[], bytes: Buffer): Buffer {
  const dictionary = `{'descr': '${descr}', 'fortran_order': False, 'shape': (${shape.join(', ')},), }`;
  const prefix = 10;
  const padding = (16 - ((prefix + dictionary.length + 1) % 16)) % 16;
  const header = Buffer.from(`${dictionary}${' '.repeat(padding)}\n`, 'latin1');
  const preamble = Buffer.alloc(prefix);
  preamble.write('\x93NUMPY', 0, 'latin1');
  preamble[6] = 1;
  preamble[7] = 0;
  preamble.writeUInt16LE(header.length, 8);
  return Buffer.concat([preamble, header, bytes]);
}

async function atlasFixture(subjects = ['potion icon', 'sword icon']): Promise<{ root: string; index: CardIndex }> {
  const root = mkdtempSync(join(tmpdir(), 'atlas-'));
  const extracted = atlasExtractedRoot(root);
  mkdirSync(extracted, { recursive: true });
  const tokenBytes = Buffer.alloc(2 * 256 * 2);
  for (let pixel = 0; pixel < 256; pixel += 1) {
    tokenBytes.writeUInt16LE(1, pixel * 2);
    tokenBytes.writeUInt16LE(2, (256 + pixel) * 2);
  }
  writeFileSync(join(extracted, 'tokens.npy'), npy('<u2', [2, 256], tokenBytes));
  writeFileSync(join(extracted, 'palette.npy'), npy('|u1', [3, 3], Buffer.from([0, 0, 0, 255, 0, 0, 0, 0, 255])));
  const index = await buildIndex(FIXTURE);
  const base = index.collections['t1:kenney-mini-dungeon@2.0']!;
  const collection: ResolvedCard = {
    ...base,
    id: ATLAS_COLLECTION_ID,
    title: 'Pixel Art Atlas',
    generation: ATLAS_GENERATION,
    collection_info: {
      ...base.collection_info!,
      vendor: 'angais',
      version: '1.4m',
      counts: { 'sprite/item': 2 },
    },
    resolved: {
      ...base.resolved,
      style_family: 'pixel-art',
      set: 'angais-pixel-art-atlas',
    },
  };
  index.collections[ATLAS_COLLECTION_ID] = collection;
  index.cards.push(collection);
  buildAtlasDatabase(atlasDatabasePath(root), {
    captions: ['red potion icon', 'blue sword icon'],
    subjects,
    storageFiles: [
      { path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}`, bytes: tokenBytes.length, format: 'npy' },
      { path: 'palette.npy', sha256: `sha256:${'b'.repeat(64)}`, bytes: 9, format: 'npy' },
    ],
  });
  return { root, index };
}

describe('Pixel Art Atlas', () => {
  it('validates a batch of atlas IDs without admitting missing or noncanonical rows', async () => {
    const { root } = await atlasFixture();
    const ids = [
      't1:angais-pixel-art-atlas/sprites/0@1.4m',
      't1:angais-pixel-art-atlas/sprites/1@1.4m',
      't1:angais-pixel-art-atlas/sprites/2@1.4m',
      't1:angais-pixel-art-atlas/sprites/01@1.4m',
    ];
    expect([...existingAtlasIds(root, ids)]).toEqual(ids.slice(0, 2));
  });

  it('counts known monster subjects separately from item sprites', async () => {
    const { root, index } = await atlasFixture(['potion icon', 'goblin']);
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    const tree = await catalogTaxonomyTree(catalogue, { allowedPacks: ['angais-pixel-art-atlas'] });
    const family = tree.nodes
      .find((node) => node.id === 'visual')
      ?.children.find((node) => node.id === 'pixel-art')
      ?.children.find((node) => node.id === 'angais-pixel-art-atlas');
    expect(family?.children.find((node) => node.id === 'items')?.count).toBe(1);
    expect(family?.children.find((node) => node.id === 'monsters')?.count).toBe(1);
    const branch = {
      type: 'visual' as const,
      look: 'pixel-art',
      family: 'angais-pixel-art-atlas',
      content: 'monsters',
      pack: 'angais-pixel-art-atlas',
    };
    const monsters = await catalogTaxonomyPage(catalogue, { allowedPacks: [branch.pack] }, branch, 1);
    expect(monsters.assets.map((asset) => [asset.id, asset.taxonomy.content])).toEqual([
      ['t1:angais-pixel-art-atlas/sprites/1@1.4m', 'monsters'],
    ]);
    expect(monsters.nextCursor).toBeNull();
    const items = await catalogTaxonomyPage(
      catalogue,
      { allowedPacks: [branch.pack] },
      { ...branch, content: 'items' },
      1,
    );
    expect(items.assets.map((asset) => asset.id)).toEqual(['t1:angais-pixel-art-atlas/sprites/0@1.4m']);
    const withoutMonster = await catalogTaxonomyTree(catalogue, {
      allowedPacks: ['angais-pixel-art-atlas'],
      excludedIds: ['t1:angais-pixel-art-atlas/sprites/1@1.4m'],
    });
    const filteredFamily = withoutMonster.nodes
      .find((node) => node.id === 'visual')
      ?.children.find((node) => node.id === 'pixel-art')
      ?.children.find((node) => node.id === 'angais-pixel-art-atlas');
    expect(filteredFamily?.children.find((node) => node.id === 'monsters')).toBeUndefined();
  }, 60_000);

  it('counts lazy atlas assets in the taxonomy and honours game exclusions', async () => {
    const { root, index } = await atlasFixture();
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    const all = await catalogTaxonomyTree(catalogue, { allowedIds: [], allowedPacks: ['angais-pixel-art-atlas'] });
    expect(all.total).toBe(2);
    expect(all.nodes.find((node) => node.id === 'visual')?.count).toBe(2);
    const allowed = await catalogTaxonomyTree(catalogue, {
      allowedPacks: ['angais-pixel-art-atlas'],
      excludedIds: ['t1:angais-pixel-art-atlas/sprites/1@1.4m'],
    });
    expect(allowed.total).toBe(1);
    const single = await catalogTaxonomyTree(catalogue, {
      allowedIds: ['t1:angais-pixel-art-atlas/sprites/0@1.4m'],
      allowedPacks: [],
    });
    expect(single.total).toBe(1);
    const atlasOnly = {
      ...catalogue,
      assets: catalogue.assets.filter((asset) => asset.pack.id === 'angais-pixel-art-atlas'),
    };
    expect(
      (
        await catalogTaxonomyTree(atlasOnly, {
          all: true,
          state: 'not-yet',
          allowedPacks: ['angais-pixel-art-atlas'],
          excludedIds: ['t1:angais-pixel-art-atlas/sprites/1@1.4m'],
        })
      ).total,
    ).toBe(1);
    expect(
      (
        await catalogTaxonomyTree(atlasOnly, {
          all: true,
          state: 'disliked',
          allowedPacks: ['angais-pixel-art-atlas'],
          excludedIds: ['t1:angais-pixel-art-atlas/sprites/1@1.4m'],
          dislikedIds: ['t1:angais-pixel-art-atlas/sprites/1@1.4m'],
        })
      ).total,
    ).toBe(1);
    expect((await catalogTaxonomyTree(catalogue, { view: 'iso' })).total).toBe(0);
  }, 60_000);

  it('prepares exact word counts without a query-time postings scan', async () => {
    const { root } = await atlasFixture();
    const dbPath = atlasDatabasePath(root);
    const previousArgs = process.execArgv;
    try {
      process.execArgv = [...previousArgs, '--input-type=module'];
      warmAtlasCounts(dbPath);
    } finally {
      process.execArgv = previousArgs;
    }
    const noScan = {
      prepare: () => {
        throw new Error('query-time scan');
      },
    } as unknown as DatabaseSync;
    await vi.waitFor(
      () => {
        expect(countAtlasMatches(noScan, dbPath, '"icon"')).toBe(2);
        expect(countAtlasMatches(noScan, dbPath, '"missing"')).toBe(0);
      },
      { timeout: 60_000, interval: 100 },
    );
  }, 90_000);

  it('includes reference-only atlas rows when browsing all uses', async () => {
    const { root, index } = await atlasFixture();
    const collection = index.collections[ATLAS_COLLECTION_ID]!;
    collection.resolved.rights.uses = ['style-reference'];
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    expect(
      searchCatalogPage(catalogue, { kind: 'sprite' }, 10).assets.filter((asset) => asset.id.includes('/sprites/')),
    ).toHaveLength(2);
    expect(searchCatalogPage(catalogue, { kind: 'sprite', use: 'in-game' }, 10).assets).toHaveLength(0);
  });

  it('classifies Atlas rows as items and pages them by caption', async () => {
    const { root, index } = await atlasFixture();
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    const path = ['visual', 'pixel', 'angais-pixel-art-atlas'];
    const categories = searchCatalogPage(catalogue, { browse: { path, sort: 'az', mode: 'categories' } }, 1);
    expect(categories.browser?.categories).toMatchObject([
      { id: 'items', count: 2, samples: [{ title: 'red potion icon' }, { title: 'blue sword icon' }] },
    ]);
    const facets = searchCatalogPage(catalogue, { browse: { path, sort: 'az', mode: 'facets' } }, 1);
    expect(facets.facets.pack).toEqual({ 'angais-pixel-art-atlas': 2 });
    expect(facets.browser?.categories).toMatchObject([{ id: 'items', count: 2, samples: [] }]);

    const query = { browse: { path: [...path, 'items'], sort: 'az' as const } };
    const first = searchCatalogPage(catalogue, query, 1);
    expect(first.assets.map(({ title }) => title)).toEqual(['blue sword icon']);
    expect(first.nextCursor).toBeTruthy();
    const second = searchCatalogPage(catalogue, query, 1, first.nextCursor!, false);
    expect(second.assets.map(({ title }) => title)).toEqual(['red potion icon']);
    expect(second.nextCursor).toBeNull();

    // Existing intake databases predate the caption index.
    const database = new DatabaseSync(atlasDatabasePath(root));
    try {
      database.exec('DROP INDEX sprites_caption');
    } finally {
      database.close();
    }
    const legacy = searchCatalogPage(catalogue, { browse: { ...query.browse, sort: 'za' } }, 2);
    expect(legacy.assets.map(({ title }) => title)).toEqual(['red potion icon', 'blue sword icon']);
  });

  it('pages the complete atlas in stable order with matching facet counts', async () => {
    const { root, index } = await atlasFixture();
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    const withoutFacets = searchCatalogPage(catalogue, { kind: 'sprite' }, 1, undefined, false);
    const first = searchCatalogPage(catalogue, { kind: 'sprite' }, 1);
    expect(withoutFacets.assets).toEqual(first.assets);
    expect(first.assets.map((asset) => asset.id)).toEqual(['t1:angais-pixel-art-atlas/sprites/0@1.4m']);
    expect(first.facets.kind.sprite).toBe(2);
    expect(first.nextCursor).toBeTruthy();
    const second = searchCatalogPage(catalogue, { kind: 'sprite' }, 1, first.nextCursor!);
    expect(second.assets.map((asset) => asset.id)).toEqual(['t1:angais-pixel-art-atlas/sprites/1@1.4m']);
    expect(second.nextCursor).toBeTruthy();
    const third = searchCatalogPage(catalogue, { kind: 'sprite' }, 1, second.nextCursor!);
    // Collection summaries rank after individual assets, as in the card search.
    expect(third.assets[0]?.id).toBe(ATLAS_COLLECTION_ID);
    expect(third.nextCursor).toBeNull();
    expect(searchCatalogPage(catalogue, { kind: 'sprite', aiGenerated: false }, 1).assets).toEqual([]);
    expect(searchCatalogPage(catalogue, { words: '!!!' }, 10).assets).toEqual([]);
    expect(
      searchCatalogPage(catalogue, { words: 'sword' }, 10).assets.some((asset) => asset.id.includes('/sprites/1@')),
    ).toBe(true);
    expect(
      searchCatalogPage(catalogue, { words: 'swords' }, 10).assets.some((asset) => asset.id.includes('/sprites/1@')),
    ).toBe(true);
  });

  it('applies an allowlist before paging atlas results and counting facets', async () => {
    const { root, index } = await atlasFixture();
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    const id = 't1:angais-pixel-art-atlas/sprites/1@1.4m';
    const result = searchCatalogPage(catalogue, { kind: 'sprite', allowedIds: [id] }, 1);
    expect(result.assets.map((asset) => asset.id)).toEqual([id]);
    expect(result.facets.kind.sprite).toBe(1);
    expect(result.nextCursor).toBeNull();
    expect(
      searchCatalogPage(catalogue, { words: 'sword', allowedIds: [id] }, 10).assets.map((asset) => asset.id),
    ).toEqual([id]);
    expect(searchCatalogPage(catalogue, { kind: 'sprite', allowedIds: [] }, 10).assets).toEqual([]);
  });

  it('applies pack admissions and asset exclusions before atlas paging and counts', async () => {
    const { root, index } = await atlasFixture();
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    const excluded = 't1:angais-pixel-art-atlas/sprites/0@1.4m';
    const included = 't1:angais-pixel-art-atlas/sprites/1@1.4m';
    const query = {
      kind: 'sprite' as const,
      allowedIds: [],
      allowedPacks: ['angais-pixel-art-atlas'],
      excludedIds: [excluded],
    };
    const result = searchCatalogPage(catalogue, query, 10);
    expect(result.assets.filter((asset) => asset.id.includes('/sprites/')).map((asset) => asset.id)).toEqual([
      included,
    ]);
    expect(result.facets.kind.sprite).toBe(1);
    expect(searchCatalogPage(catalogue, { ...query, words: 'sword' }, 10).assets.map((asset) => asset.id)).toContain(
      included,
    );
    expect(
      searchCatalogPage(catalogue, { ...query, words: 'potion' }, 10).assets.some((asset) => asset.id === excluded),
    ).toBe(false);
    expect(searchAtlas(root, index, { words: ['potion'] }, [excluded])).toEqual([]);
  });

  it('interleaves atlas hits with many relevant ordinary cards across pages', async () => {
    const { root, index } = await atlasFixture();
    const original = index.cards.find((card) => card.id.includes('character-orc'))!;
    for (let n = 0; n < 12; n++)
      index.cards.push({ ...original, id: `t1:kenney-mini-dungeon/sword-${n}@2.0`, title: 'Sword' });
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }, { id: 'kenney-mini-dungeon' }]);
    catalogue.atlas = { root, cards: index };
    const first = searchCatalogPage(catalogue, { words: 'sword', use: 'in-game' }, 3);
    // Twelve title matches outrank the atlas caption match, so it never takes the second slot.
    expect(first.assets.every((asset) => asset.id.includes('kenney-mini-dungeon/sword-'))).toBe(true);
    const ids = first.assets.map((asset) => asset.id);
    let cursor = first.nextCursor;
    while (cursor) {
      const page = searchCatalogPage(catalogue, { words: 'sword', use: 'in-game' }, 3, cursor);
      ids.push(...page.assets.map((asset) => asset.id));
      cursor = page.nextCursor;
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.includes('/sprites/1@'))).toHaveLength(1);
    expect(ids.filter((id) => id.includes('kenney-mini-dungeon/sword-'))).toHaveLength(12);
    expect(ids.indexOf('t1:angais-pixel-art-atlas/sprites/1@1.4m')).toBeGreaterThan(
      ids.indexOf('t1:kenney-mini-dungeon/sword-9@2.0'),
    );
  });

  it('asks the caller to restart when the query or the catalogue generation changed', async () => {
    const { root, index } = await atlasFixture();
    const catalogue = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    catalogue.atlas = { root, cards: index };
    const cursor = searchCatalogPage(catalogue, { kind: 'sprite' }, 1).nextCursor!;
    expect(() => searchCatalogPage(catalogue, { kind: 'sprite', use: 'in-game' }, 1, cursor)).toThrow(
      CatalogCursorExpired,
    );
    const rebuilt = buildCatalog(index, [{ id: 'angais-pixel-art-atlas' }]);
    rebuilt.atlas = { root, cards: index };
    expect(() => searchCatalogPage(rebuilt, { kind: 'sprite' }, 1, cursor)).toThrow(CatalogCursorExpired);
    expect(searchCatalogPage(catalogue, { kind: 'sprite' }, 1, cursor).assets).toHaveLength(1);
  });
  it('finds a caption and subject from disk, includes the typed marker, and honors the AI filter', async () => {
    const { root, index } = await atlasFixture();
    const hits = searchAtlas(root, index, { words: ['red', 'potion'], limit: 10 });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      id: 't1:angais-pixel-art-atlas/sprites/0@1.4m',
      title: 'red potion icon',
      describe: { objects: ['potion-icon'], description: expect.stringContaining('Subject: potion icon') },
      generation: ATLAS_GENERATION,
    });
    expect(searchAtlas(root, index, { words: ['red', 'potion'], excludeAiGenerated: true })).toEqual([]);
  });

  it('reads only the selected NPY row and writes exact native, 2x, and 4x PNGs', async () => {
    const { root, index } = await atlasFixture();
    const rgba = readAtlasRgba(atlasExtractedRoot(root), 1);
    expect([...rgba.subarray(0, 4)]).toEqual([0, 0, 255, 255]);

    const card = searchAtlas(root, index, { words: ['blue', 'sword'] })[0]!;
    const materialized = await materializeAtlasSprite(root, card);
    expect(materialized?.files.map((file) => file.path)).toEqual([
      'rendered/1.png',
      'rendered/1@2x.png',
      'rendered/1@4x.png',
    ]);
    expect(await Promise.all(materialized!.files.map((file) => sharp(file.absolute).metadata()))).toMatchObject([
      { width: 16, height: 16 },
      { width: 32, height: 32 },
      { width: 64, height: 64 },
    ]);
    const native = await sharp(materialized!.files[0]!.absolute).raw().toBuffer();
    const four = await sharp(materialized!.files[2]!.absolute).raw().toBuffer();
    expect([...native.subarray(0, 4)]).toEqual([0, 0, 255, 255]);
    expect([...four.subarray(0, 4)]).toEqual([0, 0, 255, 255]);
  });

  it('matches only the literal Atlas version and safe integer row ids', async () => {
    const { root, index } = await atlasFixture();
    expect(atlasCardById(root, index, 't1:angais-pixel-art-atlas/sprites/0@1.4m')).toBeDefined();
    expect(atlasCardById(root, index, 't1:angais-pixel-art-atlas/sprites/00@1.4m')).toBeUndefined();
    expect(atlasCardById(root, index, 't1:angais-pixel-art-atlas/sprites/0@1x4m')).toBeUndefined();
    expect(atlasCardById(root, index, 't1:angais-pixel-art-atlas/sprites/999999999999999999999@1.4m')).toBeUndefined();
  });

  it('rejects oversized NPY headers before allocating their declared size', async () => {
    const { root } = await atlasFixture();
    const malformed = Buffer.alloc(12);
    malformed.write('\x93NUMPY', 0, 'latin1');
    malformed[6] = 2;
    malformed.writeUInt32LE(0xffff_ffff, 8);
    writeFileSync(join(atlasExtractedRoot(root), 'tokens.npy'), malformed);

    expect(() => readAtlasRgba(atlasExtractedRoot(root), 0)).toThrow('invalid NPY header length');
  });

  it('rejects an NPY header without an explicit storage order', async () => {
    const { root } = await atlasFixture();
    const path = join(atlasExtractedRoot(root), 'tokens.npy');
    const malformed = readFileSync(path);
    const key = malformed.indexOf('fortran_order', 0, 'latin1');
    expect(key).toBeGreaterThan(0);
    malformed.write('missing_order', key, 'latin1');
    writeFileSync(path, malformed);

    expect(() => readAtlasRgba(atlasExtractedRoot(root), 0)).toThrow('unsupported NPY header');
  });

  it('never follows a rendered directory or destination symlink outside the Atlas root', async () => {
    const first = await atlasFixture();
    const firstCard = searchAtlas(first.root, first.index, { words: ['red', 'potion'] })[0]!;
    const outsideDir = mkdtempSync(join(tmpdir(), 'atlas-outside-'));
    symlinkSync(outsideDir, join(atlasExtractedRoot(first.root), 'rendered'), 'dir');
    await expect(materializeAtlasSprite(first.root, firstCard)).rejects.toThrow('must not be a symbolic link');

    const second = await atlasFixture();
    const secondCard = searchAtlas(second.root, second.index, { words: ['red', 'potion'] })[0]!;
    const rendered = join(atlasExtractedRoot(second.root), 'rendered');
    mkdirSync(rendered);
    const outsideFile = join(outsideDir, 'untouched.png');
    writeFileSync(outsideFile, 'untouched');
    symlinkSync(outsideFile, join(rendered, '0.png'));
    await materializeAtlasSprite(second.root, secondCard);
    expect(readFileSync(outsideFile, 'utf8')).toBe('untouched');
    expect(lstatSync(join(rendered, '0.png')).isSymbolicLink()).toBe(false);
  });

  it('keeps the previous SQLite index when a replacement build fails', async () => {
    const { root, index } = await atlasFixture();
    expect(searchAtlas(root, index, { words: ['red', 'potion'] })).toHaveLength(1);

    expect(() =>
      buildAtlasDatabase(atlasDatabasePath(root), {
        captions: ['bad\ncaption'],
        subjects: ['potion'],
        storageFiles: [],
      }),
    ).toThrow('single-line text');
    expect(searchAtlas(root, index, { words: ['red', 'potion'] })).toHaveLength(1);
  });
});
