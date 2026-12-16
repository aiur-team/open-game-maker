import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import {
  inventoryCacheDirectory,
  readInventoryCache,
  readLatestInventoryCache,
  writeInventoryCache,
} from './inventory-snapshot-cache-disk.js';

export type InventoryStamp = {
  path: string;
  dev: string;
  ino: string;
  mode: string;
  size: string;
  mtime: string;
  ctime: string;
  sha256?: string;
};

type CacheEntry = { mac: string; inventory: string; text: string; stamps: InventoryStamp[] };
const cache = new Map<string, CacheEntry>();

/** Directory timestamps detect additions/deletions; file ctime catches nested and same-size edits. */
export async function inventoryStamp(root: string, path: string): Promise<InventoryStamp> {
  const stat = await lstat(path ? join(root, path) : root, { bigint: true });
  if (stat.isSymbolicLink()) throw new Error('library contains a symbolic link');
  return {
    path,
    dev: String(stat.dev),
    ino: String(stat.ino),
    mode: String(stat.mode),
    size: String(stat.size),
    mtime: String(stat.mtimeNs),
    ctime: String(stat.ctimeNs),
  };
}

export function sameStamp(a: InventoryStamp, b: InventoryStamp): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.mode === b.mode &&
    a.size === b.size &&
    a.mtime === b.mtime &&
    a.ctime === b.ctime
  );
}

export async function inventoryStampsCurrent(root: string, stamps: readonly InventoryStamp[]): Promise<boolean> {
  // A second complete pass catches writes or additions after an earlier entry was checked.
  for (let pass = 0; pass < 2; pass++) {
    for (let start = 0; start < stamps.length; start += 64) {
      const valid = await Promise.all(
        stamps.slice(start, start + 64).map(async (before) => {
          try {
            return sameStamp(before, await inventoryStamp(root, before.path));
          } catch (error) {
            if (
              !(error as NodeJS.ErrnoException).code ||
              ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
            )
              return false;
            throw error;
          }
        }),
      );
      if (valid.some((value) => !value)) return false;
    }
  }
  return true;
}

export async function inventoryCacheLoad(root: string, hash: string, cacheDir?: string): Promise<CacheEntry | null> {
  const directory = inventoryCacheDirectory(cacheDir);
  const key = `${directory}\0${root}\0${hash}`;
  const saved = await readInventoryCache(directory, root, hash);
  if (!saved) {
    cache.delete(key);
    return null;
  }
  const prior = cache.get(key);
  if (prior?.mac === saved.mac) return prior;
  const entry = { mac: saved.mac, inventory: hash, text: saved.text, stamps: saved.stamps };
  cache.set(key, entry);
  if (cache.size > 16) cache.delete(cache.keys().next().value!);
  return entry;
}

export async function inventoryCacheLatest(root: string, cacheDir?: string): Promise<CacheEntry | null> {
  const saved = await readLatestInventoryCache(inventoryCacheDirectory(cacheDir), root);
  return saved ? { mac: saved.mac, inventory: saved.inventory, text: saved.text, stamps: saved.stamps } : null;
}

export async function inventoryCacheSet(
  root: string,
  hash: string,
  stamps: InventoryStamp[],
  text: string,
  cacheDir?: string,
): Promise<void> {
  if (!(await inventoryStampsCurrent(root, stamps))) throw new Error('inventory mismatch: library changed during scan');
  const directory = inventoryCacheDirectory(cacheDir);
  const key = `${directory}\0${root}\0${hash}`;
  const mac = await writeInventoryCache(directory, root, hash, stamps, text);
  cache.delete(key);
  if (mac) cache.set(key, { mac, inventory: hash, text, stamps });
  if (cache.size > 16) cache.delete(cache.keys().next().value!);
}
