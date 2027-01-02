import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import { CommandError } from './command.js';
import type { ReleaseGit } from './publish-history.js';

const internalDirectories = new Set(['qa', 'docs', 'review', 'tests']);

const gamePackage = /^games\/[a-z0-9][a-z0-9-]*\/package\.json$/u;
export type ReleaseFileChange = { status: string; path: string };

const lockEntries = z.record(z.string(), z.unknown());
const releaseLockfile = z.looseObject({
  importers: lockEntries,
  overrides: lockEntries.optional(),
  packages: lockEntries.optional(),
  snapshots: lockEntries.optional(),
});

/** Disable rename detection so moves across game directories include both affected paths. */
export function changedReleaseFiles(git: ReleaseGit, base: string, head: string) {
  const diff = git(['diff', '--no-renames', '--name-status', '-z', base, head, '--']);
  if (!diff.ok) return;
  const fields = diff.out.split('\0').slice(0, -1);
  const changes: ReleaseFileChange[] = [];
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

/**
 * The importers whose resolution changed, or undefined when the lockfile changed for every importer: a setting, or the
 * contents of an existing entry. `newCores` allows added overrides that only name a newly vendored core.
 */
export function changedImporters(
  git: ReleaseGit,
  base: string,
  head: string,
  { newCores = false } = {},
): string[] | undefined {
  const readLock = (revision: string) => {
    const blob = git(['show', `${revision}:pnpm-lock.yaml`]);
    if (!blob.ok) throw new CommandError('Could not read the changed lockfile for release notes.');
    try {
      return releaseLockfile.safeParse(parse(blob.out)).data;
    } catch {
      return undefined;
    }
  };
  const previous = readLock(base);
  const current = readLock(head);
  if (!previous || !current) return undefined;
  const {
    importers: before,
    packages: oldPackages,
    snapshots: oldSnapshots,
    overrides: oldOverrides = {},
    ...oldSettings
  } = previous;
  const { importers: after, packages, snapshots, overrides = {}, ...settings } = current;
  const rewritesEntry = (oldEntries: z.infer<typeof lockEntries> = {}, newEntries: z.infer<typeof lockEntries> = {}) =>
    Object.entries(oldEntries).some(
      ([key, value]) => Object.hasOwn(newEntries, key) && !isDeepStrictEqual(value, newEntries[key]),
    );
  const comparable = Object.fromEntries(
    Object.entries(overrides).filter(
      ([key, value]) => !newCores || Object.hasOwn(oldOverrides, key) || !String(value).startsWith('file:vendor/core/'),
    ),
  );
  if (
    !isDeepStrictEqual(oldSettings, settings) ||
    !isDeepStrictEqual(oldOverrides, comparable) ||
    rewritesEntry(oldPackages, packages) ||
    rewritesEntry(oldSnapshots, snapshots)
  )
    return undefined;

  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => !isDeepStrictEqual(before[key], after[key]),
  );
}

/** Scope an importer update only when shared settings and existing package resolutions are unchanged. */
export function isGameScopedReleaseLockfile(
  git: ReleaseGit,
  base: string,
  head: string,
  changes: ReleaseFileChange[],
): boolean {
  if (!changes.some(({ path, status }) => path === 'pnpm-lock.yaml' && status === 'M')) return false;
  const paths = changes.map(({ path }) => path);
  const gameImporters = new Set(
    paths.filter((path) => gamePackage.test(path)).map((path) => path.slice(0, path.lastIndexOf('/'))),
  );
  if (
    !gameImporters.size ||
    !paths.every((path) => path === 'pnpm-lock.yaml' || path.startsWith('games/') || path.startsWith('docs/'))
  ) {
    return false;
  }
  const importers = changedImporters(git, base, head);
  return importers !== undefined && importers.length > 0 && importers.every((key) => gameImporters.has(key));
}

/**
 * Whether a change that reaches this game only through shared files is about something else: it edits another game, or it
 * moves the shared core and so the version every game names. Its title then says nothing to this game's players (#5347).
 */
export function isAboutOtherGame(paths: string[], repoPath: string): boolean {
  const games = repoPath.slice(0, repoPath.lastIndexOf('/') + 1);
  if (!games) return false;
  /* Files directly in the folder of games, the version pins, and the internal files of a game say nothing. */
  const changed = new Set(
    paths.flatMap((path) => {
      const [slug, file] = path.startsWith(games) ? path.slice(games.length).split(/\/(.*)/su) : [];
      return slug && file && file !== 'package.json' && !isInternalReleasePath(path, games + slug)
        ? [games + slug]
        : [];
    }),
  );
  return !changed.has(repoPath) && (changed.size > 0 || paths.includes('vendor/core.json'));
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
