import { lstat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { ResolvedCard } from '@ogm/asset-cards';
import type { AssetsLock, LockEntry } from '@ogm/contracts/assets';

import { resolveContainedPath } from './context.js';
import { sha256File } from './lock.js';
import { repoPaths } from './resolve.js';

/** Repo files already vendored, so a new copy never overwrites another entry's different bytes. */
export function vendoredFiles(lock: AssetsLock): Map<string, { id: string; sha256: string }> {
  const found = new Map<string, { id: string; sha256: string }>();
  for (const entry of lock.assets.filter((candidate) => candidate.source === 'vendored')) {
    for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
      found.set(file.path, { id: entry.id, sha256: file.sha256 });
    }
  }
  return found;
}

/**
 * An id that was vendored (or copied by an older `gm assets use`) and is now a library reference leaves its repo
 * copies behind; delete the ones no remaining lock entry owns so the repo carries no unlocked bytes.
 */
export async function removeReplacedCopies(
  cwd: string,
  lock: AssetsLock,
  accepted: Array<{ card: ResolvedCard; existing?: LockEntry }>,
  byId: Map<string, ResolvedCard>,
): Promise<void> {
  const owned = new Set(lock.assets.flatMap((entry) => repoPaths(entry, byId.get(entry.id))));
  for (const { card, existing } of accepted) {
    if (existing === undefined) continue;
    const pinned = new Map([
      [existing.path, existing.sha256],
      ...(existing.files ?? []).map((f) => [f.path, f.sha256] as const),
    ]);
    for (const path of repoPaths(existing, card).filter((candidate) => !owned.has(candidate))) {
      const absolute = resolve(cwd, path);
      try {
        if ((await lstat(absolute)).isSymbolicLink() || (await resolveContainedPath(cwd, absolute)) === null) continue;
        /* A copy edited since it was vendored is someone's work: leave it for `gm check assets` to report. */
        const expected = pinned.get(path);
        if (expected !== undefined && (await sha256File(absolute)) !== expected) continue;
        await unlink(absolute);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
}
