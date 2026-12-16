import { createHash } from 'node:crypto';

import { gameSourcePrefix, type AssetsLock } from '@ogm/contracts';

import { mapConcurrent } from '../concurrency.js';
import { normalizeGamePath } from '../paths.js';
import type { GitHubRequest, Repository } from '../types.js';
import { gameRelative } from './game-relative.js';
import type { BoundaryFile, BoundaryInput } from './types.js';

export type PinnedFile = { path: string; sha256: string; bytes: number };
export type LockTransitionInput = BoundaryInput & {
  baseLockfile?: AssetsLock | null;
  unchangedPinnedFiles?: PinnedFile[];
  vendoredTotalBytes?: number;
  invalidPinnedPaths?: string[];
};
type SnapshotOptions = {
  request: GitHubRequest;
  repository: Repository;
  ref: string;
  gamePath?: string;
  files: BoundaryFile[];
  baseLockfile: AssetsLock | null | undefined;
  lockfile: AssetsLock | null;
  verifyChangedModes?: boolean;
};
type TreeEntry = { path?: string; type?: string; mode?: string; sha?: string; size?: number };

async function readTree(options: SnapshotOptions): Promise<Map<string, TreeEntry>> {
  const commit = await options.request<{ tree: { sha: string } }>(
    'GET /repos/{owner}/{repo}/git/commits/{commit_sha}',
    { ...options.repository, repo: options.repository.name, commit_sha: options.ref },
  );
  const tree = await options.request<{ truncated: boolean; tree: TreeEntry[] }>(
    'GET /repos/{owner}/{repo}/git/trees/{tree_sha}',
    { ...options.repository, repo: options.repository.name, tree_sha: commit.data.tree.sha, recursive: '1' },
  );
  if (tree.data.truncated) throw new Error('cannot check vendored files in a truncated tree');
  const prefix = options.gamePath === undefined ? '' : gameSourcePrefix(normalizeGamePath(options.gamePath));
  return new Map(
    tree.data.tree
      .filter((item) => item.type === 'blob' && item.path?.startsWith(prefix))
      .map((item) => [gameRelative(item.path!, options.gamePath), item]),
  );
}

async function readPinnedFile(
  options: SnapshotOptions,
  path: string,
  item: TreeEntry | undefined,
): Promise<PinnedFile | null> {
  if (!item || (item.mode !== '100644' && item.mode !== '100755') || !item.sha) return null;
  if (!Number.isSafeInteger(item.size) || item.size! < 0) throw new Error('cannot determine vendored asset size');
  if (item.size! > 25 * 1024 * 1024) return { path, sha256: '', bytes: item.size! };
  const blob = await options.request<{ content: string; encoding: string }>(
    'GET /repos/{owner}/{repo}/git/blobs/{file_sha}',
    { ...options.repository, repo: options.repository.name, file_sha: item.sha },
  );
  if (blob.data.encoding !== 'base64') throw new Error('cannot read vendored asset at the checked revision');
  const bytes = Buffer.from(blob.data.content.replaceAll('\n', ''), 'base64');
  if (bytes.length !== item.size) throw new Error('vendored asset size does not match the checked tree');
  return { path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
}

/** Inspect newly pinned unchanged files and size the resulting vendored snapshot. */
export async function inspectPinnedFiles(options: SnapshotOptions): Promise<{
  unchangedPinnedFiles: PinnedFile[];
  vendoredTotalBytes?: number;
  invalidPinnedPaths?: string[];
}> {
  const changed = new Map(options.files.map((file) => [gameRelative(file.path, options.gamePath), file]));
  const prior = new Set(
    ((options.baseLockfile === undefined ? options.lockfile : options.baseLockfile)?.assets ?? [])
      .filter((entry) => (entry.source ?? 'vendored') === 'vendored')
      .flatMap((entry) => [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])])
      .map((file) => `${gameRelative(file.path, undefined)}\0${file.sha256}`),
  );
  const files = (options.lockfile?.assets ?? [])
    .filter((entry) => (entry.source ?? 'vendored') === 'vendored')
    .flatMap((entry) => [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]);
  const paths = new Set(files.map((file) => gameRelative(file.path, undefined)));
  const candidates = new Set(
    files
      .filter((file) => !prior.has(`${gameRelative(file.path, undefined)}\0${file.sha256}`))
      .map((file) => gameRelative(file.path, undefined))
      .filter((path) => !changed.has(path)),
  );
  const changedPins = [...paths].filter((path) => changed.has(path) && changed.get(path)?.status !== 'removed');
  if (options.baseLockfile === undefined && changedPins.length === 0) return { unchangedPinnedFiles: [] };
  const needsTree =
    candidates.size > 0 ||
    (paths.size >= 3 && [...paths].some((path) => !changed.has(path))) ||
    (options.verifyChangedModes === true && changedPins.length > 0);
  const tree = needsTree ? await readTree(options) : new Map<string, TreeEntry>();
  const inspected = await mapConcurrent([...candidates], 8, (path) => readPinnedFile(options, path, tree.get(path)));
  const unchangedPinnedFiles = inspected.filter((file): file is PinnedFile => file !== null);
  const invalidPinnedPaths = options.verifyChangedModes
    ? changedPins.filter((path) => !['100644', '100755'].includes(tree.get(path)?.mode ?? ''))
    : [];

  // At most two individually valid files cannot exceed the 64 MiB aggregate limit.
  if (paths.size < 3) return { unchangedPinnedFiles, invalidPinnedPaths };
  let total = 0;
  for (const path of paths) {
    const change = changed.get(path);
    if (change) {
      total += change.status === 'removed' ? 0 : change.bytes;
      continue;
    }
    const size = tree.get(path)?.size;
    if (!Number.isSafeInteger(size) || size! < 0) throw new Error('cannot determine vendored asset size in the tree');
    total += size!;
  }
  return { unchangedPinnedFiles, invalidPinnedPaths, vendoredTotalBytes: total };
}
