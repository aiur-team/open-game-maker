import { createHash } from 'node:crypto';

import { AssetsLockSchema, ROOT_GAME_PATH, type LockEntry } from '@ogm/contracts';
import { CORE_PIN } from '@ogm/game-repo-template/core-pin-record';
import { isPinPath } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';

import { binaryExtension, binaryFile } from '../boundary/blob-input.js';
import { gameRelative } from '../boundary/game-relative.js';
import { isVendored, MAX_UNVENDORED_BINARY_BYTES } from '../boundary/rules/vendored.js';

/** `bytes` is absent before the file is read; what its name and size already decide needs no read. */
type SourceFile = { path: string; size: number; bytes?: Buffer };

function lockEntries(lock: string | undefined): LockEntry[] {
  try {
    const parsed = AssetsLockSchema.safeParse(JSON.parse(lock ?? ''));
    return parsed.success ? parsed.data.assets : [];
  } catch {
    return [];
  }
}

/**
 * Which files of a game's source are originals that may not leave the server: every file that the boundary counts as
 * asset bytes, unless the game's lock pins these bytes at this path as free to pass on. An unreadable lock frees none.
 */
export function originalsWithheld(options: {
  lock: string | undefined;
  gamePath: string;
  ogmDir: string | undefined;
}): (file: SourceFile) => boolean {
  const pinPrefix = options.ogmDir ? `${options.ogmDir}/` : '';
  const kinds = options.gamePath === ROOT_GAME_PATH ? [CORE_PIN, INSTANCE_PIN] : [INSTANCE_PIN];
  const isPackage = (path: string) =>
    path.startsWith(pinPrefix) && kinds.some((kind) => isPinPath(kind, path.slice(pinPrefix.length)));

  const free = new Set<string>();
  const freePaths = new Set<string>();
  const boundPaths = new Set<string>();
  const boundBytes = new Set<string>();
  for (const entry of lockEntries(options.lock)) {
    const passesOn = entry.rights.redistribution === 'free';
    for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
      const path = gameRelative(file.path, undefined);
      if (!passesOn) boundBytes.add(file.sha256);
      if (!isVendored(entry)) continue;
      if (passesOn) freePaths.add(path);
      if (passesOn) free.add(`${path}\0${file.sha256}`);
      else boundPaths.add(path);
    }
  }

  return ({ path, size, bytes }) => {
    const sha256 = bytes && createHash('sha256').update(bytes).digest('hex');
    if (boundPaths.has(path) || (sha256 !== undefined && boundBytes.has(sha256))) return true;
    const binary = bytes ? binaryFile(path, bytes) : binaryExtension(path);
    const asset = path.startsWith('assets/') || (binary && size > MAX_UNVENDORED_BINARY_BYTES && !isPackage(path));
    if (!asset) return false;
    return sha256 === undefined ? !freePaths.has(path) : !free.has(`${path}\0${sha256}`);
  };
}
