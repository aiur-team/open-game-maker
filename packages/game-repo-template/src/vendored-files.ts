import { createHash } from 'node:crypto';
import { posix } from 'node:path';

import type { AssetsLock } from '@ogm/contracts';

import type { StandaloneFile } from './repo.js';

/** Include only the repo files pinned by the lock, without replacing scaffold files. */
export function checkedVendoredFiles(
  lock: AssetsLock,
  supplied: Pick<StandaloneFile, 'path' | 'content'>[],
  scaffold: StandaloneFile[],
): StandaloneFile[] {
  const required = new Map<string, string>();
  const restrictedHashes = new Set(
    lock.assets
      .filter((asset) => asset.source === 'blob' && asset.rights.redistribution !== 'free')
      .flatMap((asset) => [asset.sha256, ...(asset.files ?? []).map((file) => file.sha256)]),
  );
  for (const entry of lock.assets.filter((asset) => asset.source === 'vendored')) {
    for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
      if (restrictedHashes.has(file.sha256)) throw new Error(`${file.path}: asset matches a restricted blob`);
      if (file.path !== posix.normalize(file.path) || file.path.includes('\\')) {
        throw new Error(`${file.path}: use a normalized repo path`);
      }
      const previous = required.get(file.path);
      if (previous !== undefined && previous !== file.sha256) throw new Error(`${file.path}: conflicting asset hashes`);
      required.set(file.path, file.sha256);
    }
  }
  const occupied = new Set(scaffold.map((file) => posix.normalize(file.path)));
  for (const path of required.keys()) {
    if (occupied.has(path)) throw new Error(`${path}: vendored asset collides with a scaffold file`);
  }
  const paths = new Set([...occupied, ...required.keys()]);
  for (const path of paths) {
    for (let parent = posix.dirname(path); parent !== '.'; parent = posix.dirname(parent)) {
      if (paths.has(parent)) throw new Error(`${path}: vendored asset collides with another file`);
    }
  }
  const result: StandaloneFile[] = [];
  for (const file of supplied) {
    const expected = required.get(file.path);
    if (expected === undefined || occupied.has(file.path))
      throw new Error(`${file.path}: unexpected or duplicate file`);
    const digest = createHash('sha256').update(file.content).digest('hex');
    if (digest !== expected) throw new Error(`${file.path}: sha256 does not match assets.lock.json`);
    occupied.add(file.path);
    result.push({ path: file.path, content: file.content });
  }
  for (const path of required.keys()) {
    if (!occupied.has(path)) throw new Error(`${path}: vendored asset file is missing`);
  }
  return result;
}
