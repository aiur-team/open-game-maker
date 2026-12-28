import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import type { LockEntry } from '@ogm/contracts';

import { fixtureAssetInventory } from '../../../scripts/test/fixture-asset-inventory.js';

import {
  createLibraryInventory,
  inventoryMatches,
  isInventoryHostVerification,
  inventorySources,
  parseLibraryInventory,
  verifyInventoryHashes,
  verifyLibraryInventory,
} from '../src/inventory-snapshot.js';
import { libraryHashStatus } from '../src/vendored-inventory.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return { ...original, readFile: vi.fn(original.readFile), lstat: vi.fn(original.lstat) };
});

function library(): string {
  const root = mkdtempSync(join(tmpdir(), 'inventory-snapshot-'));
  const pack = join(root, 'packs', 'example');
  mkdirSync(join(pack, '1', 'extracted'), { recursive: true });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'example', version: '1', files: 1 }], inspiration: [] }),
  );
  writeFileSync(
    join(pack, 'pack.json'),
    JSON.stringify({ id: 'example', current: '1', versions: { '1': { extracted_files: 1 } } }),
  );
  writeFileSync(join(pack, '1', 'extracted', 'asset.txt'), 'fixture');
  writeFileSync(join(pack, '1', 'hash-manifest.txt'), `${hash('fixture')}  7  asset.txt\n`);
  return root;
}

describe('portable library inventory', () => {
  it('issues an immutable host proof scoped to the checked inventory checksum', async () => {
    const root = library();
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    const proof = await verifyLibraryInventory(root, inventory);
    expect(isInventoryHostVerification(proof, inventory.sha256)).toBe(true);
    expect(isInventoryHostVerification(proof, hash('different'))).toBe(false);
    expect(isInventoryHostVerification({ sha256: inventory.sha256 }, inventory.sha256)).toBe(false);
    expect(Object.isFrozen(proof)).toBe(true);
    const coldCache = mkdtempSync(join(tmpdir(), 'inventory-host-proof-'));
    const fullProof = await verifyLibraryInventory(root, inventory, { fresh: true, cacheDir: coldCache });
    expect(isInventoryHostVerification(fullProof, inventory.sha256)).toBe(true);
  });

  it('finds library hashes offline and refuses a snapshot whose checksum drifted', async () => {
    const text = await createLibraryInventory(library(), []);
    const inventory = parseLibraryInventory(text);
    expect(Buffer.from(inventory.hashes, 'base64').length).toBe(32);
    expect(inventoryMatches(inventory, new Set([hash('fixture'), hash('other')]), [])).toEqual(
      new Set([hash('fixture')]),
    );
    const modified = JSON.parse(text);
    modified.recordsSha256 = hash('other');
    expect(() => parseLibraryInventory(JSON.stringify(modified))).toThrow(/inventory.*(checksum|mismatch)/i);
    expect(() => {
      inventory.recordsSha256 = hash('other');
    }).toThrow();
  });

  it('rejects a pack missing from the catalogue even if it has no pack metadata', async () => {
    const root = library();
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    await verifyLibraryInventory(root, inventory);
    mkdirSync(join(root, 'packs', 'missing', '1', 'extracted'), { recursive: true });
    writeFileSync(join(root, 'packs', 'missing', '1', 'extracted', 'new.txt'), 'not catalogued');
    await expect(verifyLibraryInventory(root, inventory)).rejects.toThrow(/inventory mismatch/i);
  });

  it('invalidates a warm cache after a same-size nested file changes and checks again when fresh', async () => {
    const root = library();
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    await verifyLibraryInventory(root, inventory);
    await verifyLibraryInventory(root, inventory, { fresh: true });
    writeFileSync(join(root, 'packs', 'example', '1', 'extracted', 'asset.txt'), 'changed');
    expect(readFileSync(join(root, 'packs', 'example', '1', 'extracted', 'asset.txt'), 'utf8')).toBe('changed');
    await expect(verifyLibraryInventory(root, inventory)).rejects.toThrow(/inventory mismatch/i);
    await expect(verifyLibraryInventory(root, inventory, { fresh: true })).rejects.toThrow(/inventory mismatch/i);
  });

  it('revalidates live file and directory metadata for fresh checks without rebuilding cards', async () => {
    const root = library();
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    await verifyLibraryInventory(root, inventory);
    const spy = vi.mocked(fsPromises.readFile);
    spy.mockClear();
    await verifyLibraryInventory(root, inventory);
    expect(spy).not.toHaveBeenCalled();
    vi.mocked(fsPromises.lstat).mockClear();
    await verifyLibraryInventory(root, inventory, { fresh: true });
    expect(vi.mocked(fsPromises.lstat)).toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it.each(['directory', 'file'] as const)('refuses a %s changed immediately after its first stat', async (kind) => {
    const root = library();
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    const folder = join(root, 'packs', 'example', '1', 'extracted');
    const file = join(folder, 'asset.txt');
    const target = kind === 'directory' ? folder : file;
    const lstat = vi.mocked(fsPromises.lstat);
    const original = lstat.getMockImplementation()!;
    let injected = false;
    lstat.mockImplementation(async (...args) => {
      const result = await original(...args);
      if (!injected && String(args[0]) === target) {
        injected = true;
        writeFileSync(kind === 'directory' ? join(folder, 'late.txt') : file, 'changed');
      }
      return result;
    });
    try {
      await expect(verifyLibraryInventory(root, inventory, { fresh: true })).rejects.toThrow(/inventory mismatch/i);
      expect(injected).toBe(true);
    } finally {
      lstat.mockImplementation(original);
    }
  });
});

describe('packs the game does not use', () => {
  const used = 't1:example/asset@1';
  /** A second pack whose manifest no longer fits its file, and a part-finished import beside it. */
  function withDamagedPack(): string {
    const root = library();
    const pack = join(root, 'packs', 'damaged');
    mkdirSync(join(pack, '1', 'extracted'), { recursive: true });
    mkdirSync(join(root, 'packs', '.other.part'));
    writeFileSync(join(root, 'packs', '.other.part', 'half.bin'), 'half imported');
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: ['example', 'damaged'].map((id) => ({ id, version: '1', files: 1 })),
        inspiration: [],
      }),
    );
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({ id: 'damaged', current: '1', versions: { '1': { extracted_files: 1 } } }),
    );
    writeFileSync(join(pack, '1', 'extracted', 'other.txt'), 'edited after intake');
    writeFileSync(join(pack, '1', 'hash-manifest.txt'), `${hash('before')}  6  other.txt\n`);
    return root;
  }

  it('does not block making the inventory, which still counts their files', async () => {
    const root = withDamagedPack();
    const inventory = parseLibraryInventory(await createLibraryInventory(root, [], { assetIds: [used] }));
    const hashes = new Set([hash('edited after intake'), hash('half imported')]);
    expect(inventoryMatches(inventory, hashes)).toEqual(hashes);
    /* Verification stays strict about the whole library, warm cache or not. */
    await expect(verifyLibraryInventory(root, inventory)).rejects.toThrow(/: damaged$/u);
  });

  it('verifies past an uncatalogued dot folder, and names any other uncatalogued folder', async () => {
    const root = library();
    mkdirSync(join(root, 'packs', '.other.part'));
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    await expect(verifyLibraryInventory(root, inventory, { fresh: true })).resolves.toBeDefined();
    mkdirSync(join(root, 'packs', 'omitted'));
    await expect(verifyLibraryInventory(root, inventory, { fresh: true })).rejects.toThrow(/: omitted$/u);
  });

  it('names a damaged pack the game does use, even with a cached snapshot', async () => {
    const root = withDamagedPack();
    const cacheDir = mkdtempSync(join(tmpdir(), 'inventory-used-pack-'));
    await createLibraryInventory(root, [], { cacheDir, assetIds: [used] });
    await expect(
      createLibraryInventory(root, [], { cacheDir, assetIds: [used, 't1:damaged/asset@1'] }),
    ).rejects.toThrow(/inventory mismatch.*: damaged$/u);
    await expect(createLibraryInventory(root, ['t1:damaged/asset@1'])).rejects.toThrow(/: damaged$/u);
  });
});

describe('portable inventory matching', () => {
  it('includes card-only hashes even when the search index ignores their card directory', async () => {
    const root = library();
    const cards = join(root, 'packs', 'example', 'cards');
    mkdirSync(cards, { recursive: true });
    const fixture = fileURLToPath(
      new URL('./fixtures/library/packs/kenney-mini-dungeon/cards/character-orc.card.json', import.meta.url),
    );
    const card = JSON.parse(readFileSync(fixture, 'utf8'));
    const cardOnly = hash('only in ignored card');
    card.source.files[0].sha256 = `sha256:${cardOnly}`;
    card.source.content_hash = `sha256:${cardOnly}`;
    writeFileSync(join(cards, 'item.card.json'), JSON.stringify(card));
    writeFileSync(join(cards, '.indexignore'), '');
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    expect(inventoryMatches(inventory, new Set([cardOnly]))).toEqual(new Set([cardOnly]));
  });

  it('fails closed when an ignored card has malformed source hashes', async () => {
    const root = library();
    const cards = join(root, 'packs', 'example', 'cards');
    mkdirSync(cards, { recursive: true });
    writeFileSync(join(cards, '.indexignore'), '');
    writeFileSync(join(cards, 'bad.card.json'), JSON.stringify({ source: { files: [{ sha256: 'invalid' }] } }));
    await expect(createLibraryInventory(root, [])).rejects.toThrow(/inventory mismatch/i);
  });

  it('does not exempt Atlas IDs placed in another pack', async () => {
    const root = library();
    const cards = join(root, 'packs', 'example', 'cards');
    mkdirSync(cards, { recursive: true });
    const fixture = fileURLToPath(
      new URL('./fixtures/library/packs/kenney-mini-dungeon/cards/character-orc.card.json', import.meta.url),
    );
    const card = JSON.parse(readFileSync(fixture, 'utf8'));
    const id = 't1:angais-pixel-art-atlas/sprites/0@1.4m';
    const copied = hash('copied elsewhere');
    card.id = id;
    card.collection = 't1:angais-pixel-art-atlas@1.4m';
    card.source.files[0].sha256 = `sha256:${copied}`;
    card.source.content_hash = `sha256:${copied}`;
    writeFileSync(join(cards, 'copy.card.json'), JSON.stringify(card));
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    const asset = { id, path: 'sprites/0.png', sha256: copied } as LockEntry;
    expect(inventoryMatches(inventory, new Set([copied]), [asset])).toEqual(new Set([copied]));
  });
});

describe('other library inventory sources', () => {
  it('includes documented payload directories and detects a nested addition after caching', async () => {
    const root = library();
    for (const dir of ['audio-styles/moods', 'tools/tool/1', 'private/catalogue-thumbnails/taxonomy-v1']) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'asset.bin'), dir);
    }
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    const expected = new Set(
      ['audio-styles/moods', 'tools/tool/1', 'private/catalogue-thumbnails/taxonomy-v1'].map(hash),
    );
    expect(inventoryMatches(inventory, expected)).toEqual(expected);
    await verifyLibraryInventory(root, inventory);
    writeFileSync(join(root, 'audio-styles/moods/new.mp3'), 'new montage');
    await expect(verifyLibraryInventory(root, inventory, { fresh: true })).rejects.toThrow(/inventory mismatch/i);
  });

  it('tracks the blocklist feed without treating its transient cache as inventory', async () => {
    const root = library();
    const folder = join(root, 'private', 'blocklist');
    mkdirSync(folder, { recursive: true });
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    writeFileSync(join(folder, 'cache.json'), '{"transient":true}');
    await expect(verifyLibraryInventory(root, inventory)).resolves.toBeDefined();
    const blocked = hash('blocklist-only');
    writeFileSync(join(folder, 'redistribution-none.txt'), `${blocked}  14  private/file.png\n`);
    await expect(verifyLibraryInventory(root, inventory)).rejects.toThrow(/inventory mismatch/i);
    const updated = parseLibraryInventory(await createLibraryInventory(root, []));
    expect(inventoryMatches(updated, new Set([blocked]))).toEqual(new Set([blocked]));
  });

  it('does not serialize sensitive library filenames and still detects drift', async () => {
    const root = library();
    const secret = 'license-serial-ABCD-1234-download.example';
    const target = join(root, 'packs', 'example', '1', 'extracted', `${secret}.txt`);
    writeFileSync(target, 'private filename');
    writeFileSync(
      join(root, 'packs', 'example', 'pack.json'),
      JSON.stringify({ id: 'example', current: '1', versions: { '1': { extracted_files: 2 } } }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'example', version: '1', files: 2 }], inspiration: [] }),
    );
    writeFileSync(
      join(root, 'packs', 'example', '1', 'hash-manifest.txt'),
      `${hash('fixture')}  7  asset.txt\n${hash('private filename')}  16  ${secret}.txt\n`,
    );
    const text = await createLibraryInventory(root, []);
    expect(text).not.toContain(secret);
    const inventory = parseLibraryInventory(text);
    await verifyLibraryInventory(root, inventory);
    writeFileSync(target, 'changed filename');
    await expect(verifyLibraryInventory(root, inventory)).rejects.toThrow(/inventory mismatch/i);
  });

  it('includes hashes recorded only in a private manifest', async () => {
    const root = library();
    mkdirSync(join(root, 'private', 'hash-manifests'), { recursive: true });
    writeFileSync(join(root, 'private', 'hash-manifests', 'collection.txt'), `${hash('absent')}  6  old.png\n`);
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    expect(inventoryMatches(inventory, new Set([hash('absent')]))).toEqual(new Set([hash('absent')]));
  });
});

describe('Atlas inventory matching', () => {
  it('only exempts the exact Atlas row and refuses duplicate bytes from another pack', async () => {
    const root = library();
    const id = 'angais-pixel-art-atlas';
    const pack = join(root, 'packs', id);
    mkdirSync(join(pack, '1.4m', 'extracted', 'rendered'), { recursive: true });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [
          { id: 'example', version: '1', files: 1 },
          { id, version: '1.4m', files: 1 },
        ],
        inspiration: [],
      }),
    );
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({ id, current: '1.4m', versions: { '1.4m': { extracted_files: 1 } } }),
    );
    writeFileSync(join(pack, '1.4m', 'extracted', 'rendered', '0.png'), 'atlas');
    writeFileSync(join(pack, '1.4m', 'hash-manifest.txt'), `${hash('atlas')}  5  rendered/0.png\n`);
    const asset = { id: `t1:${id}/sprites/0@1.4m`, path: 'sprites/0.png', sha256: hash('atlas') } as LockEntry;
    const wanted = new Set([asset.sha256]);
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    expect(inventoryMatches(inventory, wanted, [asset])).toEqual(new Set());
    expect(
      libraryHashStatus(verifyInventoryHashes(inventory, wanted, new Set([5]), [asset]), asset.sha256, asset.id, 5),
    ).toBe('safe');
    writeFileSync(join(root, 'packs', 'example', '1', 'extracted', 'asset.txt'), 'atlas');
    writeFileSync(join(root, 'packs', 'example', '1', 'hash-manifest.txt'), `${hash('atlas')}  5  asset.txt\n`);
    const duplicate = parseLibraryInventory(await createLibraryInventory(root, []));
    expect(inventoryMatches(duplicate, wanted, [asset])).toEqual(wanted);
  });

  it('allows generated Atlas rows outside the imported-file count without omitting their hashes', async () => {
    const root = library();
    const id = 'angais-pixel-art-atlas';
    const pack = join(root, 'packs', id);
    mkdirSync(join(pack, '1.4m', 'extracted', 'rendered'), { recursive: true });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [
          { id: 'example', version: '1', files: 1 },
          { id, version: '1.4m', files: 1 },
        ],
        inspiration: [],
      }),
    );
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({ id, current: '1.4m', versions: { '1.4m': { extracted_files: 1 } } }),
    );
    writeFileSync(join(pack, '1.4m', 'extracted', 'source.dat'), 'source');
    writeFileSync(join(pack, '1.4m', 'extracted', 'rendered', '0.png'), 'generated');
    const inventory = parseLibraryInventory(await createLibraryInventory(root, []));
    const asset = { id: `t1:${id}/sprites/0@1.4m`, path: 'sprites/0.png', sha256: hash('generated') } as LockEntry;
    expect(inventoryMatches(inventory, new Set([asset.sha256]), [asset])).toEqual(new Set());
    expect(inventoryMatches(inventory, new Set([asset.sha256]), [])).toEqual(new Set([asset.sha256]));
  });
});

describe('inventory source rights', () => {
  it('preserves verified source rights for offline derivative checks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'inventory-sources-'));
    const fixture = fileURLToPath(new URL('./fixtures/library/', import.meta.url));
    cpSync(fixture, root, { recursive: true });
    fixtureAssetInventory(root);
    const id = 't1:synty-polygon-goblin-war-camp/buildings/sm-bld-prop-torch-01@v3';
    const inventory = parseLibraryInventory(await createLibraryInventory(root, [id]));
    expect(inventorySources(inventory).get(id)?.rights.redistribution).toBe('in-build');
    expect(inventory.atlasRecords).toEqual([]);
    expect(Object.isFrozen(inventory.sources[0]?.rights.uses)).toBe(true);
    await verifyLibraryInventory(root, inventory, { fresh: true });
  });

  it('reports an inventory larger than the commit boundary', () => {
    expect(() => parseLibraryInventory(' '.repeat(80 * 1024 * 1024 + 1))).toThrow(/80 MiB/);
  });
});
