import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { buildIndex } from '@ogm/asset-cards';

import { resolveContainedPath } from './context.js';
import { LINE, libraryPath } from './packs/hashwalk.js';

async function directories(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function readManifest(path: string, hashes: ReadonlySet<string>, matches: Set<string>): Promise<void> {
  try {
    const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
    for await (const line of lines) {
      const match = LINE.exec(line);
      if (match && hashes.has(match[1]!)) matches.add(match[1]!);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function manifestMatches(root: string, hashes: ReadonlySet<string>, matches: Set<string>): Promise<void> {
  const privatePath = join(root, 'private/hash-manifests');
  const privateFiles = await readdir(privatePath, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const file of privateFiles) {
    if (matches.size === hashes.size) return;
    if (file.isFile()) await readManifest(join(privatePath, file.name), hashes, matches);
  }
  for (const top of ['packs', 'sets', 'inspiration']) {
    const topPath = join(root, top);
    for (const pack of await directories(topPath)) {
      const packPath = join(topPath, pack);
      for (const version of await directories(packPath)) {
        if (matches.size === hashes.size) return;
        await readManifest(join(packPath, version, 'hash-manifest.txt'), hashes, matches);
      }
    }
  }
}

/** Imported manifests and validated asset cards supply hashes without opening extracted assets. */
export async function libraryMatches(root: string, hashes: ReadonlySet<string>): Promise<Set<string>> {
  await readdir(root);
  const matches = new Set<string>();
  await manifestMatches(root, hashes, matches);
  if (matches.size < hashes.size) {
    const index = await buildIndex(root);
    for (const collection of Object.values(index.collections)) {
      const key = collection.collection_info?.hash_manifest;
      if (!key) continue;
      const path = libraryPath(root, key);
      if (!path) throw new Error('invalid library hash manifest path');
      let contained: string | null;
      try {
        contained = await resolveContainedPath(root, path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      if (!contained) throw new Error('library hash manifest escapes the library');
      await readManifest(contained, hashes, matches);
    }
    for (const card of index.cards) {
      for (const file of card.source?.files ?? []) {
        const sha256 = file.sha256.replace(/^sha256:/, '');
        if (hashes.has(sha256)) matches.add(sha256);
      }
    }
  }
  return matches;
}
