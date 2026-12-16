import fs, {
  fstatSync,
  existsSync,
  openSync,
  closeSync,
  chmodSync,
  mkdirSync,
  readdirSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';

import { LIBRARY_INVENTORY_FILE, MAX_LIBRARY_INVENTORY_BYTES } from '@ogm/asset-cards';
import { expect, it, vi } from 'vitest';

import { checkedGameInventory } from '../src/asset-inventory.js';
import { readInventoryText } from '../src/inventory-io.js';
import { stagePublishMetadata } from '../src/stage-game-manifest.js';
import { tempDir } from './helpers.js';

function oversizedInventory(): { game: string; path: string } {
  const game = tempDir('gm-inventory-limit-');
  const path = join(game, LIBRARY_INVENTORY_FILE);
  writeFileSync(path, '{}');
  truncateSync(path, MAX_LIBRARY_INVENTORY_BYTES + 1);
  return { game, path };
}

it('rejects an oversized sparse inventory before reading it', async () => {
  const { game, path } = oversizedInventory();
  const fd = openSync(path, 'r');
  const identity = fstatSync(fd);
  closeSync(fd);
  const probe = await open(path, 'r');
  const prototype = Object.getPrototypeOf(probe);
  await probe.close();
  const original = prototype.readFile;
  let unboundedReads = 0;
  const spy = vi.spyOn(prototype, 'readFile').mockImplementation(function (this: { fd: number }, ...args: unknown[]) {
    const current = fstatSync(this.fd);
    if (current.dev === identity.dev && current.ino === identity.ino) {
      unboundedReads++;
      throw new Error('unbounded inventory read');
    }
    return original.apply(this, args);
  });
  try {
    await expect(checkedGameInventory(game, null)).rejects.toThrow(/80 MiB/i);
    expect(unboundedReads).toBe(0);
  } finally {
    spy.mockRestore();
  }
});

it('refuses to copy an oversized sparse inventory into the trusted snapshot', () => {
  const { game } = oversizedInventory();
  const destination = tempDir('gm-inventory-stage-');
  expect(() => stagePublishMetadata(game, destination, [LIBRARY_INVENTORY_FILE], true)).toThrow(/80 MiB/i);
  expect(existsSync(join(destination, LIBRARY_INVENTORY_FILE))).toBe(false);
});

it('stops at the limit when the file grows after its initial size check', async () => {
  const game = tempDir('gm-growing-inventory-');
  const path = join(game, LIBRARY_INVENTORY_FILE);
  writeFileSync(path, '{}');
  const probe = await open(path, 'r');
  const identity = await probe.stat();
  const prototype = Object.getPrototypeOf(probe);
  await probe.close();
  const original = prototype.stat;
  const spy = vi.spyOn(prototype, 'stat').mockImplementation(async function (this: { fd: number }, ...args: unknown[]) {
    const info = await original.apply(this, args);
    const current = fstatSync(this.fd);
    if (current.dev === identity.dev && current.ino === identity.ino) {
      truncateSync(path, MAX_LIBRARY_INVENTORY_BYTES + 1);
    }
    return info;
  });
  try {
    await expect(readInventoryText(path)).rejects.toThrow(/80 MiB/i);
  } finally {
    spy.mockRestore();
  }
});

it('removes a temporary snapshot if the final copy cannot be installed', () => {
  const game = tempDir('gm-inventory-source-');
  const destination = tempDir('gm-inventory-stage-');
  writeFileSync(join(game, LIBRARY_INVENTORY_FILE), '{}');
  mkdirSync(join(destination, LIBRARY_INVENTORY_FILE));
  expect(() => stagePublishMetadata(game, destination, [LIBRARY_INVENTORY_FILE], true)).toThrow();
  expect(readdirSync(destination)).toEqual([LIBRARY_INVENTORY_FILE]);
});

it('preserves readable source permissions on the completed snapshot', () => {
  const game = tempDir('gm-inventory-source-');
  const destination = tempDir('gm-inventory-stage-');
  const path = join(game, LIBRARY_INVENTORY_FILE);
  writeFileSync(path, '{}');
  chmodSync(path, 0o644);
  stagePublishMetadata(game, destination, [LIBRARY_INVENTORY_FILE], true);
  expect(statSync(join(destination, LIBRARY_INVENTORY_FILE)).mode & 0o777).toBe(0o644);
});

it('removes the partial copy when the source grows past the limit', () => {
  const game = tempDir('gm-growing-stage-');
  const destination = tempDir('gm-inventory-stage-');
  const path = join(game, LIBRARY_INVENTORY_FILE);
  writeFileSync(path, '{}');
  const fd = openSync(path, 'r');
  const identity = fstatSync(fd);
  closeSync(fd);
  const original = fs.fstatSync;
  const spy = vi.spyOn(fs, 'fstatSync').mockImplementation((descriptor, options) => {
    const info = original(descriptor, options as undefined);
    if (info.dev === identity.dev && info.ino === identity.ino) truncateSync(path, MAX_LIBRARY_INVENTORY_BYTES + 1);
    return info;
  });
  syncBuiltinESMExports();
  try {
    expect(() => stagePublishMetadata(game, destination, [LIBRARY_INVENTORY_FILE], true)).toThrow(/80 MiB/i);
    expect(readdirSync(destination)).toEqual([]);
  } finally {
    spy.mockRestore();
    syncBuiltinESMExports();
  }
});
