import { LIBRARY_INVENTORY_FILE } from '@ogm/asset-cards';
import { gameSourcePath } from '@ogm/contracts';

import { normalizeGamePath } from '../paths.js';
import type { GitHubRequest, Repository } from '../types.js';
import { gameRelative } from './game-relative.js';
import { BoundaryInputError } from './input-error.js';
import type { BoundaryFile, BoundaryInput } from './types.js';

export type TreeEntry = { path?: string; type?: string; mode?: string; sha?: string; size?: number };

const ROOT_MANIFEST = 'gm.manifest.json';
const OVERLAY_MANIFEST = 'ogm/gm.manifest.json';
const REGULAR_MODES = new Set(['100644', '100755']);
const METADATA = ['assets.lock.json', LIBRARY_INVENTORY_FILE, 'package.json', 'pnpm-lock.yaml', 'source.json'];

export function ogmMetadataPath(input: Pick<BoundaryInput, 'gamePath' | 'ogmDir'>, file: string): string {
  if (input.ogmDir) return `${input.ogmDir}/${file}`;
  return gameSourcePath(input.gamePath === undefined ? '' : normalizeGamePath(input.gamePath), file);
}

export function dependencyLockPath(input: Pick<BoundaryInput, 'ogmDir'>): string {
  return input.ogmDir ? `${input.ogmDir}/pnpm-lock.yaml` : 'pnpm-lock.yaml';
}

/** Select the fixed overlay only for a root game. The repository remains the owner of every asset path. */
export function detectOverlay(entries: TreeEntry[], gamePath?: string): 'ogm' | undefined {
  if (gamePath !== undefined && gamePath !== '') return undefined;
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const directory = byPath.get('ogm');
  if (directory && (directory.mode === '120000' || directory.type === 'commit'))
    throw new BoundaryInputError('ogm must be a regular directory');
  const overlay = byPath.get(OVERLAY_MANIFEST);
  if (!overlay) return undefined;
  if (byPath.has(ROOT_MANIFEST) || byPath.has('.ogm-build.json'))
    throw new BoundaryInputError('root and overlay manifests are ambiguous');
  for (const path of [OVERLAY_MANIFEST, ...METADATA.map((name) => `ogm/${name}`)]) {
    const entry = byPath.get(path);
    if (entry && (entry.type !== 'blob' || !REGULAR_MODES.has(entry.mode ?? ''))) {
      throw new BoundaryInputError(`${path} must be a regular file`);
    }
  }
  if (!byPath.has('ogm/assets.lock.json')) throw new BoundaryInputError('overlay assets.lock.json is missing');
  return 'ogm';
}

/** GitHub's contents API may dereference a link, so layout detection uses the actual tree. */
export async function readCommitTree(
  request: GitHubRequest,
  repository: Repository,
  sha: string,
): Promise<TreeEntry[]> {
  const commit = await request<{ tree: { sha: string } }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
    ...repository,
    repo: repository.name,
    commit_sha: sha,
  });
  const response = await request<{ truncated: boolean; tree: TreeEntry[] }>(
    'GET /repos/{owner}/{repo}/git/trees/{tree_sha}',
    {
      ...repository,
      repo: repository.name,
      tree_sha: commit.data.tree.sha,
      recursive: '1',
    },
  );
  if (response.data.truncated) throw new BoundaryInputError('github tree response is truncated');
  return response.data.tree;
}

export function inlineTreeEntries(files: BoundaryFile[], base: TreeEntry[] = []): TreeEntry[] {
  const tree = new Map(base.map((entry) => [entry.path, entry]));
  for (const file of files) {
    const path = gameRelative(file.path, undefined);
    tree.set(path, { path, type: 'blob', mode: file.mode ?? '100644' });
  }
  return [...tree.values()];
}

export function layoutChanged(path: string | undefined): boolean {
  return (
    path === '.ogm-build.json' ||
    path === ROOT_MANIFEST ||
    path === OVERLAY_MANIFEST ||
    path === 'ogm' ||
    path === 'assets.lock.json' ||
    path === 'ogm/assets.lock.json'
  );
}
