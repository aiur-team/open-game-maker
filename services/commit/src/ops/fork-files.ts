import { scopedLockfile } from '../boundary/lockfile-scope.js';
import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { CommitResult } from '../types.js';
import type { FolderEntry } from './game-folder.js';
import type { ContentFile } from './git-data.js';
import { readInstanceFile, type InstanceBase } from './instance-game-files.js';
import { copyInstanceLockImporter } from './instance-lockfile.js';

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/**
 * The files a fork inside the shared repository needs to build again: its own package name, and an importer in the root
 * lockfile, which installs frozen. The importer is the original's on main, so the dependency lists come from main too.
 * Empty when the original has none.
 */
export async function forkBuildFiles(
  base: InstanceBase,
  source: { path: string; sha: string },
  folder: string,
  entries: FolderEntry[],
): Promise<ContentFile[] | CommitResult> {
  if (!entries.some((entry) => entry.path === 'package.json')) return [];
  const manifestPath = `${source.path}/package.json`;
  const lock = await readInstanceFile(base, 'pnpm-lock.yaml').catch((error: unknown) => {
    if (error instanceof GitHubRequestError && error.status === 404) return null;
    throw error;
  });
  const updatedLock = lock && copyInstanceLockImporter(lock, source.path, folder);
  if (!lock || !updatedLock) return [];
  const [copied, current] = (
    await Promise.all([
      readInstanceFile({ ...base, sha: source.sha }, manifestPath),
      readInstanceFile(base, manifestPath),
    ])
  ).map((text) => JSON.parse(text) as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>];
  for (const section of SECTIONS) {
    if (current[section] === undefined) delete copied[section];
    else copied[section] = current[section];
  }
  copied.name = `@game/${folder.slice('games/'.length)}`;
  const manifest = `${JSON.stringify(copied, null, 2)}\n`;
  if (!scopedLockfile(lock, updatedLock, folder, manifest))
    return refused('denylist', 'instance lockfile update would change another game', 'pnpm-lock.yaml');
  return [
    { path: `${folder}/package.json`, content: manifest },
    { path: 'pnpm-lock.yaml', content: updatedLock },
  ];
}
