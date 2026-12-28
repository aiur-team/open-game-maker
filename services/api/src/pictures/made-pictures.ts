import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, statfs, utimes } from 'node:fs/promises';
import { join } from 'node:path';

import { writeThumbnailFile } from '@ogm/asset-cards';

/* Pictures this server has made before, kept by what they were made from. Only copies live here: any file may be
   deleted at any time and is made again from its original. Callers check access before they ask. */
const MAX_BYTES = 1024 ** 3;
const DISK_RESERVE = 1024 ** 3;
const ENTRY = /^[a-f0-9]{64}$/u;
const STALE_TEMPORARY_MS = 60 * 60_000;

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest();
const pending = new Map<string, Promise<Buffer>>();
let cleaning = Promise.resolve();

export const madePictureDirectory = (gamesRoot: string) => join(gamesRoot, '.made-pictures');

/** A kept file is the hash of its picture followed by the picture, so a damaged one is made again. */
async function kept(path: string): Promise<Buffer | undefined> {
  const file = await readFile(path).catch(() => undefined);
  if (!file) return;
  const picture = file.subarray(32);
  if (!sha256(picture).equals(file.subarray(0, 32))) return;
  const now = new Date();
  await utimes(path, now, now).catch(() => {});
  return picture;
}

/** Delete the least recently used pictures until the rest fit. */
export async function trimMadePictures(directory: string, maxBytes = MAX_BYTES): Promise<void> {
  const files: { path: string; bytes: number; used: number }[] = [];
  for (const name of await readdir(directory)) {
    const path = join(directory, name);
    const info = await stat(path).catch(() => undefined);
    if (!info?.isFile()) continue;
    if (ENTRY.test(name)) files.push({ path, bytes: info.size, used: info.mtimeMs });
    else if (name.endsWith('.tmp') && Date.now() - info.mtimeMs > STALE_TEMPORARY_MS) await rm(path, { force: true });
  }
  let total = files.reduce((sum, file) => sum + file.bytes, 0);
  for (const file of files.sort((a, b) => a.used - b.used)) {
    if (total <= maxBytes) break;
    await rm(file.path, { force: true });
    total -= file.bytes;
  }
}

async function keep(directory: string, path: string, picture: Buffer): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const space = await statfs(directory);
  if (space.bavail * space.bsize < DISK_RESERVE + picture.length) return;
  await writeThumbnailFile(path, Buffer.concat([sha256(picture), picture]));
  cleaning = cleaning.then(() => trimMadePictures(directory)).catch(() => {});
  await cleaning;
}

/**
 * The picture named by `recipe`, which must say everything that decides its bytes. It is made once: later calls read
 * it from disk, and calls that arrive while it is being made share that one conversion.
 */
export function madePicture(directory: string, recipe: string, make: () => Promise<Buffer>): Promise<Buffer> {
  const path = join(directory, sha256(recipe).toString('hex'));
  let job = pending.get(path);
  if (!job) {
    job = (async () => {
      const found = await kept(path);
      if (found) return found;
      const picture = await make();
      // A full or read-only disk must not lose the picture that was just made.
      await keep(directory, path, picture).catch(() => {});
      return picture;
    })().finally(() => pending.delete(path));
    pending.set(path, job);
  }
  return job;
}
