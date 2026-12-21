import type { GitHubRequest } from './qa-new-game-folder-github.js';
import { object } from './qa-new-game-pull-candidates.js';
import { verifyQaRemovalLock } from './qa-new-game-lockfile.js';

function sha(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{40}$/u.test(value)) throw new Error('invalid GitHub SHA');
  return value;
}

export async function verifyQaRemovalCommit(
  root: string,
  folder: string,
  scopePaths: readonly string[],
  head: string,
  request: GitHubRequest,
) {
  const slug = folder.slice('games/'.length);
  const commit = object(await request('GET', `${root}/git/commits/${head}`));
  if (commit.message !== `Remove QA game ${slug}` || !Array.isArray(commit.parents) || commit.parents.length !== 1)
    throw new Error('QA cleanup branch has an unexpected commit');
  const parent = object(await request('GET', `${root}/git/commits/${sha(object(commit.parents[0]).sha)}`));
  async function leaves(tree: unknown) {
    const result = object(await request('GET', `${root}/git/trees/${sha(object(tree).sha)}?recursive=1`));
    if (result.truncated !== false || !Array.isArray(result.tree)) throw new Error('QA cleanup tree is incomplete');
    const entries = new Map<string, { mode: string; type: string; sha: string }>();
    for (const item of result.tree) {
      const entry = object(item);
      if (entry.type === 'tree') continue;
      if (typeof entry.path !== 'string' || typeof entry.mode !== 'string' || typeof entry.type !== 'string')
        throw new Error('invalid QA cleanup tree');
      if (entry.path.split('/').some((part) => !part || part === '.' || part === '..'))
        throw new Error('invalid QA cleanup path');
      if (entries.has(entry.path)) throw new Error('duplicate QA cleanup path');
      entries.set(entry.path, { mode: entry.mode, type: entry.type, sha: sha(entry.sha) });
    }
    return entries;
  }
  const before = await leaves(parent.tree);
  const after = await leaves(commit.tree);
  let removed = 0;
  for (const [path, value] of before) {
    const next = after.get(path);
    if (next?.sha === value.sha && next.type === value.type && next.mode === value.mode) {
      after.delete(path);
      continue;
    }
    if (
      path === 'pnpm-lock.yaml' &&
      next?.mode === '100644' &&
      next.type === 'blob' &&
      value.mode === '100644' &&
      value.type === 'blob'
    ) {
      await verifyQaRemovalLock(root, folder, head, request);
      after.delete(path);
      removed += 1;
      continue;
    }
    if (after.has(path) || (!path.startsWith(`${folder}/`) && !scopePaths.includes(path)))
      throw new Error('QA cleanup branch changes other files');
    removed += 1;
  }
  if (!removed || after.size) throw new Error('QA cleanup branch changes other files');
}
