import { constants } from 'node:fs';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import type { InventoryStamp } from './inventory-snapshot-cache.js';
import { MAX_LIBRARY_INVENTORY_BYTES } from './inventory-snapshot-limits.js';

type CacheData = { version: 3; root: string; inventory: string; stamps: InventoryStamp[]; text: string };
type DiskData = CacheData & { mac: string };
type LatestData = { root: string; inventory: string };
const MAX_BYTES = 512 * 1024 * 1024;
const hex = /^[a-f0-9]{64}$/u;
const number = /^-?[0-9]{1,32}$/u;

export function inventoryCacheDirectory(path?: string): string {
  return resolve(path ?? join(homedir(), '.cache', 'ogm', 'assets', 'inventory'));
}

const reported = new Set<string>();

/** Without the cache every check reads the library again, for minutes, so a refused folder is named once (#5163). */
function reportRefused(path: string, error: unknown): void {
  if (reported.has(path)) return;
  reported.add(path);
  console.warn(`asset inventory cache ${path} is not used: ${error instanceof Error ? error.message : String(error)}`);
}

async function directory(path: string, privateMode: boolean): Promise<void> {
  const info = await lstat(path);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    info.uid !== process.getuid?.() ||
    (info.mode & (privateMode ? 0o077 : 0o022)) !== 0
  )
    throw new Error(
      `${path} must be a folder of this account that ${privateMode ? 'only it can open' : 'no other account can write to'}`,
    );
}

async function cacheDirectory(path: string, create: boolean): Promise<void> {
  const home = resolve(homedir());
  const inside = relative(home, path);
  if (inside === '' || (!inside.startsWith(`..${sep}`) && inside !== '..' && !isAbsolute(inside))) {
    await directory(home, false);
    if ((await realpath(home)) !== home) throw new Error('cache home is a symbolic link');
    let current = home;
    const parts = inside.split(sep).filter(Boolean);
    for (const [index, part] of parts.entries()) {
      current = join(current, part);
      if (create) {
        try {
          await mkdir(current, { mode: 0o700 });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      await directory(current, index === parts.length - 1);
    }
    if (!parts.length) await directory(home, true);
    return;
  }
  await directory(path, true);
  if ((await realpath(path)) !== path) throw new Error('cache directory contains a symbolic link');
  const parent = await lstat(dirname(path));
  const sticky = (parent.mode & 0o1000) !== 0;
  if (((parent.mode & 0o022) !== 0 && !sticky) || (parent.uid !== process.getuid?.() && parent.uid !== 0 && !sticky)) {
    throw new Error('untrusted cache parent');
  }
}

/** False, and said once, when the folder is refused; a cache that was never written is no fault. */
async function readableDirectory(path: string): Promise<boolean> {
  try {
    await cacheDirectory(path, false);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') reportRefused(path, error);
    return false;
  }
}

async function secureRead(path: string, maxBytes: number): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (
      !before.isFile() ||
      before.uid !== process.getuid?.() ||
      (before.mode & 0o077) !== 0 ||
      before.nlink !== 1 ||
      before.size > maxBytes
    )
      throw new Error('untrusted cache file');
    const data = await file.readFile();
    const after = await file.stat();
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    )
      throw new Error('cache changed');
    return data;
  } finally {
    await file.close();
  }
}

async function secret(path: string, create: boolean): Promise<Buffer> {
  const keyPath = join(path, '.key');
  if (create) {
    try {
      const file = await open(
        keyPath,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      );
      try {
        await file.writeFile(randomBytes(32));
      } finally {
        await file.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  const data = await secureRead(keyPath, 32);
  if (data.length !== 32) throw new Error('invalid cache key');
  return data;
}

function cachePath(path: string, root: string, inventory: string): string {
  const key = createHash('sha256').update(root).update('\0').update(inventory).digest('hex');
  return join(path, `${key}.cache`);
}

function latestPath(path: string, root: string): string {
  return join(path, `${createHash('sha256').update(root).digest('hex')}.latest`);
}

function validPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    (path === '' ||
      (!path.startsWith('/') &&
        !path.includes('\\') &&
        !path.includes('\0') &&
        path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')))
  );
}

function validStamps(value: unknown): value is InventoryStamp[] {
  if (!Array.isArray(value) || !value.length) return false;
  const paths = new Map<string, boolean>();
  for (const item of value) {
    if (
      !item ||
      typeof item !== 'object' ||
      !validPath(item.path) ||
      paths.has(item.path) ||
      Object.keys(item).some(
        (key) => !['path', 'dev', 'ino', 'mode', 'size', 'mtime', 'ctime', 'sha256'].includes(key),
      ) ||
      !['dev', 'ino', 'mode', 'size', 'mtime', 'ctime'].every(
        (key) => typeof item[key] === 'string' && number.test(item[key]),
      ) ||
      ['dev', 'ino', 'mode', 'size'].some((key) => item[key].startsWith('-'))
    )
      return false;
    const mode = BigInt(item.mode) & 0o170000n;
    if (mode !== 0o040000n && mode !== 0o100000n) return false;
    if (mode === 0o100000n ? typeof item.sha256 !== 'string' || !hex.test(item.sha256) : item.sha256 !== undefined)
      return false;
    paths.set(item.path, mode === 0o040000n);
  }
  if (paths.get('') !== true || paths.get('catalog.json') !== false) return false;
  for (const path of paths.keys()) {
    if (!path) continue;
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (paths.get(parent) !== true) return false;
  }
  return true;
}

function mac(key: Buffer, data: CacheData | LatestData): string {
  return createHmac('sha256', key).update(JSON.stringify(data)).digest('hex');
}

export async function readInventoryCache(path: string, root: string, inventory: string): Promise<DiskData | null> {
  try {
    if (!(await readableDirectory(path))) return null;
    const key = await secret(path, false);
    const parsed: unknown = JSON.parse(
      (await secureRead(cachePath(path, root, inventory), MAX_BYTES)).toString('utf8'),
    );
    if (!parsed || typeof parsed !== 'object') return null;
    const { version, root: foundRoot, inventory: foundInventory, stamps, text, mac: foundMac } = parsed as DiskData;
    if (
      version !== 3 ||
      foundRoot !== root ||
      foundInventory !== inventory ||
      !validStamps(stamps) ||
      typeof text !== 'string' ||
      Buffer.byteLength(text) > MAX_LIBRARY_INVENTORY_BYTES ||
      typeof foundMac !== 'string' ||
      !hex.test(foundMac)
    )
      return null;
    const expected = mac(key, { version, root, inventory, stamps, text });
    if (!timingSafeEqual(Buffer.from(foundMac, 'hex'), Buffer.from(expected, 'hex'))) return null;
    return { version, root, inventory, stamps, text, mac: foundMac };
  } catch {
    return null;
  }
}

export async function readLatestInventoryCache(path: string, root: string): Promise<DiskData | null> {
  try {
    if (!(await readableDirectory(path))) return null;
    const key = await secret(path, false);
    const parsed: unknown = JSON.parse((await secureRead(latestPath(path, root), 4096)).toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const { root: foundRoot, inventory, mac: signature } = parsed as LatestData & { mac: string };
    if (
      foundRoot !== root ||
      typeof inventory !== 'string' ||
      !hex.test(inventory) ||
      typeof signature !== 'string' ||
      !hex.test(signature)
    )
      return null;
    const expected = mac(key, { root, inventory });
    if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))) return null;
    return await readInventoryCache(path, root, inventory);
  } catch {
    return null;
  }
}

async function writeAtomic(path: string, target: string, text: string): Promise<void> {
  let temporary: string | undefined;
  try {
    try {
      await secureRead(target, MAX_BYTES);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    temporary = join(path, `.${randomUUID()}.tmp`);
    const file = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(text);
    } finally {
      await file.close();
    }
    await rename(temporary, target);
  } finally {
    if (temporary) await unlink(temporary).catch(() => undefined);
  }
}

export async function writeInventoryCache(
  path: string,
  root: string,
  inventory: string,
  stamps: InventoryStamp[],
  text: string,
): Promise<string | null> {
  try {
    await cacheDirectory(path, true);
    if (!validStamps(stamps)) return null;
    const key = await secret(path, true);
    if (Buffer.byteLength(text) > MAX_LIBRARY_INVENTORY_BYTES) return null;
    const data: CacheData = { version: 3, root, inventory, stamps, text };
    const signature = mac(key, data);
    const serialized = JSON.stringify({ ...data, mac: signature });
    if (Buffer.byteLength(serialized) > MAX_BYTES) return null;
    await writeAtomic(path, cachePath(path, root, inventory), serialized);
    const latest = { root, inventory };
    await writeAtomic(path, latestPath(path, root), JSON.stringify({ ...latest, mac: mac(key, latest) }));
    return signature;
  } catch (error) {
    reportRefused(path, error);
    return null;
  }
}
