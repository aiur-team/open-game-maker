import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import type { ReleaseGit } from './publish-history.js';

const internalDirectories = new Set(['qa', 'docs', 'review', 'tests']);

const gamePackage = /^games\/[a-z0-9][a-z0-9-]*\/package\.json$/u;

const lockEntries = z.record(z.string(), z.unknown());
const releaseLockfile = z.looseObject({
  importers: lockEntries,
  packages: lockEntries.optional(),
  snapshots: lockEntries.optional(),
});

/** Disable rename detection so moves across game directories include both affected paths. */
export function changedReleaseFiles(git: ReleaseGit, base: string, head: string) {
  const diff = git(['diff', '--no-renames', '--name-status', '-z', base, head, '--']);
  if (!diff.ok) return;
  const fields = diff.out.split('\0').slice(0, -1);
  const changes: { status: string; path: string }[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    const status = fields[index];
    const path = fields[index + 1];
    if (!status || !path) return;
    changes.push({ status, path });
  }
  return changes;
}

export function isInternalReleasePath(path: string, repoPath: string): boolean {
  const prefix = repoPath ? `${repoPath}/` : '';
  if (!path.startsWith(prefix)) return false;
  const relative = path.slice(prefix.length);
  const slash = relative.indexOf('/');
  return slash !== -1 && internalDirectories.has(relative.slice(0, slash));
}

/** Scope an importer update only when shared settings and existing package resolutions are unchanged. */
export function isGameScopedReleaseLockfile(git: ReleaseGit, base: string, head: string, paths: string[]): boolean {
  if (!paths.includes('pnpm-lock.yaml')) return false;
  const gameImporters = new Set(
    paths.filter((path) => gamePackage.test(path)).map((path) => path.slice(0, path.lastIndexOf('/'))),
  );
  if (
    !gameImporters.size ||
    !paths.every((path) => path === 'pnpm-lock.yaml' || path.startsWith('games/') || path.startsWith('docs/'))
  ) {
    return false;
  }
  const readLock = (revision: string) => {
    const blob = git(['show', `${revision}:pnpm-lock.yaml`]);
    if (!blob.ok) return;
    try {
      return releaseLockfile.safeParse(parse(blob.out)).data;
    } catch {
      return undefined;
    }
  };
  const previous = readLock(base);
  const current = readLock(head);
  if (!previous || !current) return false;
  const { importers: before, packages: oldPackages, snapshots: oldSnapshots, ...oldSettings } = previous;
  const { importers: after, packages, snapshots, ...settings } = current;
  const rewritesEntry = (oldEntries: z.infer<typeof lockEntries> = {}, newEntries: z.infer<typeof lockEntries> = {}) =>
    Object.entries(oldEntries).some(
      ([key, value]) => Object.hasOwn(newEntries, key) && !isDeepStrictEqual(value, newEntries[key]),
    );
  if (
    !isDeepStrictEqual(oldSettings, settings) ||
    rewritesEntry(oldPackages, packages) ||
    rewritesEntry(oldSnapshots, snapshots)
  )
    return false;

  const importers = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...importers].filter((key) => !isDeepStrictEqual(before[key], after[key]));
  return changed.length > 0 && changed.every((key) => gameImporters.has(key));
}

/** The executor's generated core-pin roll-forward may update manifests and vendored package pins. */
export function isCoreBumpRelease(paths: string[]): boolean {
  return (
    paths.includes('vendor/core.json') &&
    paths.some((path) => path.startsWith('vendor/core/')) &&
    paths.every(
      (path) =>
        path === 'vendor/core.json' ||
        path.startsWith('vendor/core/') ||
        path === 'pnpm-lock.yaml' ||
        path === 'pnpm-workspace.yaml' ||
        gamePackage.test(path),
    )
  );
}
