import { isDeepStrictEqual } from 'node:util';

import { StrictDesignDocSchema, type AssetsLock } from '@ogm/contracts';

import { isGameAllowlistPath } from './allowlist-path.js';
import { gameRelative } from './game-relative.js';
import { ogmMetadataPath } from './overlay.js';
import type { LockTransitionInput } from './pinned-files.js';
import { isVendored } from './rules/vendored.js';
import type { BoundaryInput } from './types.js';

/** What the saves write, besides design documents and the allowed-asset files. Scenery names locked assets by id. */
const SAVED_FILES = ['assets.lock.json', 'CREDITS.md', 'gm.manifest.json', 'scenery.json'];
const ASSET_FOLDER = /(?:^|\/)(?:assets|art)\//iu;

/** Every entry and setting the lock had is still there unchanged, and every new entry is a library reference. */
function onlyAddsReferences(before: AssetsLock | null | undefined, after: AssetsLock): boolean {
  if (!before) return false;
  const next = new Map(after.assets.map((entry) => [entry.id, entry]));
  const held = new Set(before.assets.map(({ id }) => id));
  // `minor` only says which schema revision wrote the lock.
  const settings = (lock: AssetsLock) => ({ ...lock, minor: undefined, assets: undefined });
  return (
    isDeepStrictEqual(settings(before), settings(after)) &&
    before.assets.every((entry) => isDeepStrictEqual(entry, next.get(entry.id))) &&
    after.assets.every((entry) => held.has(entry.id) || entry.source === 'library')
  );
}

/** Known by its content, since each game chooses its own folder. The save itself reads these files with this schema. */
function isDesignDocument(path: string, content = ''): boolean {
  if (!path.endsWith('.json') || ASSET_FOLDER.test(path)) return false;
  try {
    return StrictDesignDocSchema.safeParse(JSON.parse(content)).success;
  } catch {
    return false;
  }
}

/**
 * Whether a commit holds nothing but what the editor's saves write (a picked asset, design values, the allowed assets).
 * Such a commit leaves the game's own asset files alone, so there are no bytes to compare with the library (#3680).
 * This reads the files the commit writes and the lock before and after, never what the caller says it is doing. Any
 * other file may be an asset, or vouch for one as `host-media/assets.lock.json` does, so the answer is then no.
 */
export function leavesAssetFilesAlone(input: BoundaryInput): boolean {
  if (input.mode !== 'diff' || !input.exactFiles || input.promotion || !input.lockfile) return false;
  const lockPath = ogmMetadataPath(input, 'assets.lock.json');
  const { baseLockfile } = input as LockTransitionInput;
  const lockChanged =
    baseLockfile !== undefined || input.files.some(({ path }) => gameRelative(path, undefined) === lockPath);
  if (lockChanged && !onlyAddsReferences(baseLockfile, input.lockfile)) return false;
  const saved = new Set(SAVED_FILES.map((file) => ogmMetadataPath(input, file)));
  const pinned = new Set(
    input.lockfile.assets
      .filter(isVendored)
      .flatMap((entry) => [entry.path, ...(entry.files ?? []).map(({ path }) => path)])
      .map((path) => gameRelative(path, undefined)),
  );
  return input.files.every((file) => {
    if (file.status === 'removed' || file.binary || (file.mode ?? '100644') !== '100644') return false;
    const path = gameRelative(file.path, undefined);
    const inGame = gameRelative(file.path, input.gamePath);
    if (pinned.has(inGame)) return false;
    return saved.has(path) || isGameAllowlistPath(path, input.gamePath ?? '') || isDesignDocument(inGame, file.content);
  });
}
