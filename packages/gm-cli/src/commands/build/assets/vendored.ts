import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { AssetsLock, LockEntry } from '@ogm/contracts';
import { inventoryMatches, inventorySources } from '@ogm/asset-cards';
import { noFileGrant } from '@ogm/asset-cards/host-grants';
import { derivativeFailures } from '@ogm/game-repo-template';

import { checkedGameInventory, hasGameInventory, hostGameAssets, isStagedRoot } from '../../../asset-inventory.js';
import type { GmContext } from '../../../command.js';
import { stagedFileGrants, ungrantedFile } from '../../../file-grants.js';
import { entrySource, isLibraryVendor } from '../../../resolve.js';
import { assertNoSymlinks } from './files.js';
import type { BuildFailure } from './types.js';

const MIB = 1024 * 1024;
export const MAX_FILE_BYTES = 25 * MIB;
const MAX_GAME_BYTES = 64 * MIB;

function lockedFiles(entry: LockEntry): Array<{ path: string; sha256: string }> {
  return [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])];
}

/** Validate the files actually present in this game, including companions and duplicate path aliases. */
export async function vendoredFailures(
  cwd: string,
  assetsRoot: string | null,
  lock: AssetsLock,
  options: Pick<GmContext, 'stagedAssetsRoot' | 'inventorySourceRoot'> = {},
  metadata = cwd,
): Promise<BuildFailure[]> {
  const vendored = lock.assets.filter((entry) => entrySource(entry) === 'vendored');
  if (!vendored.length) return [];
  const failures: BuildFailure[] = vendored
    .filter((entry) => isLibraryVendor(entry.id))
    .map((entry) => ({ id: entry.id, message: 'library assets must be referenced, not vendored' }));
  const grants = await stagedFileGrants((await isStagedRoot(assetsRoot, options.stagedAssetsRoot)) ? assetsRoot : null);
  for (const entry of vendored) {
    if (entry.rights.redistribution === 'free') continue;
    const path = await ungrantedFile(grants, 'private-rights', cwd, lockedFiles(entry));
    if (path === undefined) continue;
    const missing = grants ? `: ${path}${noFileGrant('private-rights')}` : '';
    failures.push({ id: entry.id, message: `repo files require free redistribution${missing}` });
  }
  if (failures.length) return failures;
  const libraryHashes = new Set(
    lock.assets
      .filter((entry) => entrySource(entry) === 'library')
      .flatMap((entry) => lockedFiles(entry).map((f) => f.sha256)),
  );
  const restrictedHashes = new Set(
    lock.assets
      .filter((entry) => entry.source === 'blob' && entry.rights.redistribution !== 'free')
      .flatMap((entry) => lockedFiles(entry).map((file) => file.sha256)),
  );
  const hashes = new Set(
    vendored
      .flatMap((entry) => lockedFiles(entry).map((file) => file.sha256))
      .filter((hash) => !libraryHashes.has(hash)),
  );
  const refuseCopy = async (entry: LockEntry, file: { path: string; sha256: string }) => {
    if (!libraryHashes.has(file.sha256) || !(await ungrantedFile(grants, 'library-copy', cwd, [file]))) return;
    const missing = grants ? noFileGrant('library-copy') : '';
    failures.push({ id: entry.id, message: `${file.path} matches a library asset; reference it instead${missing}` });
  };
  let total = 0;
  const counted = new Set<string>();
  for (const entry of vendored) {
    for (const file of lockedFiles(entry)) {
      await refuseCopy(entry, file);
      if (restrictedHashes.has(file.sha256)) {
        failures.push({ id: entry.id, message: `${file.path} matches a restricted blob asset` });
      }
      const path = resolve(cwd, file.path);
      if (counted.has(path)) continue;
      await assertNoSymlinks(cwd, path);
      counted.add(path);
      try {
        const info = await stat(path);
        if (!info.isFile()) continue;
        total += info.size;
        if (info.size > MAX_FILE_BYTES) failures.push({ id: entry.id, message: `${file.path} exceeds 25 MiB` });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
  if (total > MAX_GAME_BYTES) {
    failures.push({ id: 'assets.lock.json', message: 'vendored game assets exceed 64 MiB in total' });
  }
  if (failures.length) return failures;
  try {
    let checked: { sources: ReturnType<typeof inventorySources>; matches: Iterable<string> } | null;
    if (await hasGameInventory(metadata)) {
      const { inventory } = await checkedGameInventory(metadata, assetsRoot, {
        stagedRoot: options.stagedAssetsRoot,
        committedRoot: options.inventorySourceRoot,
      });
      checked = { sources: inventorySources(inventory), matches: inventoryMatches(inventory, hashes, vendored) };
    } else {
      checked = await hostGameAssets(cwd, assetsRoot, lock.assets, options.stagedAssetsRoot);
    }
    if (checked) {
      for (const { entry, detail } of derivativeFailures(lock.assets, [], checked.sources)) {
        failures.push({ id: entry.id, message: detail });
      }
      for (const hash of checked.matches) if (hashes.has(hash)) libraryHashes.add(hash);
    }
  } catch (error) {
    return [
      { id: 'assets.lock.json', message: error instanceof Error ? error.message : 'asset inventory unavailable' },
    ];
  }
  for (const entry of vendored) for (const file of lockedFiles(entry)) await refuseCopy(entry, file);
  return failures;
}
