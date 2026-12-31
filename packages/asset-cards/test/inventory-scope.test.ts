import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

import { beforeEach, expect, it, vi } from 'vitest';

import {
  createLibraryInventory,
  inventoryMatches,
  parseLibraryInventory,
  uncoveredPacks,
  verifyLibraryInventory,
} from '../src/inventory-snapshot.js';

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  return { ...real, createReadStream: vi.fn(real.createReadStream), readFileSync: vi.fn(real.readFileSync) };
});
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, readFile: vi.fn(real.readFile), open: vi.fn(real.open) };
});

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const USED = 't1:used/item@1';
let root: string;
let cacheDir: string;

function addPack(id: string, ids: string[], text = `${id} bytes`): void {
  const pack = join(root, 'packs', id);
  fs.mkdirSync(join(pack, '1', 'extracted'), { recursive: true });
  fs.writeFileSync(join(pack, '1', 'extracted', 'item.txt'), text);
  fs.writeFileSync(join(pack, '1', 'hash-manifest.txt'), `${hash(text)}  ${text.length}  item.txt\n`);
  const versions = { '1': { extracted_files: 1 } };
  fs.writeFileSync(join(pack, 'pack.json'), JSON.stringify({ id, current: '1', versions }));
  const packs = ids.map((name) => ({ id: name, version: '1', files: 1 }));
  fs.writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs, inspiration: [] }));
}

/** Every library file opened since the last call, by whichever way of reading it. */
function opened(): string[] {
  const readers = [fs.createReadStream, fs.readFileSync, fsPromises.readFile, fsPromises.open];
  const paths = readers.flatMap((reader) =>
    vi.mocked(reader as typeof fs.readFileSync).mock.calls.map(([path]) => path),
  );
  for (const reader of readers) vi.mocked(reader as typeof fs.readFileSync).mockClear();
  return paths
    .map((path) => relative(root, String(path)).split(sep).join('/'))
    .filter((path) => !path.startsWith('..'));
}

const create = (assetIds = [USED], onPack?: Parameters<typeof createLibraryInventory>[2]['onPack']) =>
  createLibraryInventory(root, [], { cacheDir, assetIds, onPack });

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'inventory-scope-'));
  cacheDir = fs.mkdtempSync(join(tmpdir(), 'inventory-scope-cache-'));
  addPack('used', ['used']);
  addPack('unused', ['used', 'unused']);
  opened();
});

it('opens no file of a pack the game does not use, to create or to verify', async () => {
  const text = await create();
  const created = opened();
  expect(created).toContain('packs/used/1/extracted/item.txt');
  expect(created.filter((path) => path.startsWith('packs/unused'))).toEqual([]);

  const cold = fs.mkdtempSync(join(tmpdir(), 'inventory-scope-cold-'));
  await verifyLibraryInventory(root, parseLibraryInventory(text), { fresh: true, cacheDir: cold });
  const verified = opened();
  expect(verified).toContain('packs/used/1/extracted/item.txt');
  expect(verified.filter((path) => path.startsWith('packs/unused'))).toEqual([]);
});

it('stays the same and still verifies after an unrelated pack is added or edited', async () => {
  const text = await create();
  addPack('later', ['used', 'unused', 'later']);
  fs.writeFileSync(join(root, 'packs/unused/1/extracted/item.txt'), 'edited after intake');
  await expect(verifyLibraryInventory(root, parseLibraryInventory(text), { cacheDir })).resolves.toBeDefined();
  expect(await create()).toBe(text);
});

it('still notices a change in a used pack, also in a folder that did not exist before', async () => {
  const inventory = parseLibraryInventory(await create());
  fs.mkdirSync(join(root, 'derived/used'), { recursive: true });
  fs.writeFileSync(join(root, 'derived/used/variant.txt'), 'variant');
  await expect(verifyLibraryInventory(root, inventory, { cacheDir })).rejects.toThrow(/inventory mismatch/);
  expect(inventoryMatches(parseLibraryInventory(await create()), new Set([hash('variant')]))).toEqual(
    new Set([hash('variant')]),
  );
});

it('makes a new inventory when the game starts using another pack', async () => {
  const before = parseLibraryInventory(await create());
  const wanted = new Set(['used bytes', 'unused bytes'].map(hash));
  expect(inventoryMatches(before, wanted)).toEqual(new Set([hash('used bytes')]));
  const ids = [USED, 't1:unused/item@1', 't3:my-game/art/item'];
  expect(uncoveredPacks(before, ids)).toEqual(['unused']);
  const after = parseLibraryInventory(await create(ids));
  expect(uncoveredPacks(after, ids)).toEqual([]);
  expect(inventoryMatches(after, wanted)).toEqual(wanted);
});

it('refuses a used pack the library does not hold, by name', async () => {
  await expect(create([USED, 't1:gone/item@1'])).rejects.toThrow(/inventory mismatch.*: gone$/u);
});

it('reports each pack before it is read', async () => {
  const seen: unknown[] = [];
  await create([USED, 't1:unused/item@1'], (progress) => seen.push(progress));
  expect(seen).toEqual([
    { pack: 'unused', index: 1, total: 2 },
    { pack: 'used', index: 2, total: 2 },
  ]);
});
