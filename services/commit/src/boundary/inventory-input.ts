import { LIBRARY_INVENTORY_FILE, MAX_LIBRARY_INVENTORY_BYTES } from '@ogm/asset-cards';

import { GitHubRequestError } from '../github-request.js';
import type { GitHubRequest, Repository } from '../types.js';
import { gameRelative } from './game-relative.js';
import type { BoundaryFile } from './types.js';
import { ogmMetadataPath, type TreeEntry } from './overlay.js';
import { fetchBlob } from './blob-input.js';

export function inventoryPath(gamePath?: string, ogmDir?: 'ogm'): string {
  return ogmMetadataPath({ gamePath, ogmDir }, LIBRARY_INVENTORY_FILE);
}

type Content = { content?: string; encoding?: string; sha?: string; type?: string };

function inventoryContent(data: Content): string | null {
  if (data.encoding !== 'base64' || data.content === undefined) return null;
  const bytes = Buffer.from(data.content.replaceAll('\n', ''), 'base64');
  if (bytes.length > MAX_LIBRARY_INVENTORY_BYTES || bytes.includes(0)) return null;
  return bytes.toString('utf8');
}

/** Read the inventory at the pinned head; large GitHub content responses fall back to their blob. */
export async function readInventory(
  request: GitHubRequest,
  repository: Repository,
  ref: string,
  gamePath?: string,
  ogmDir?: 'ogm',
): Promise<string | null> {
  let data: Content;
  try {
    ({ data } = await request<Content>('GET /repos/{owner}/{repo}/contents/{path}', {
      ...repository,
      repo: repository.name,
      path: inventoryPath(gamePath, ogmDir),
      ref,
    }));
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return null;
    throw error;
  }
  if (data.type === 'symlink') return null;
  if (data.encoding === 'base64') return inventoryContent(data);
  if (!data.sha) return null;
  const blob = await request<Content>('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
    ...repository,
    repo: repository.name,
    file_sha: data.sha,
  });
  return inventoryContent(blob.data);
}

export async function selectedInventory(options: {
  files: BoundaryFile[];
  request: GitHubRequest;
  repository: Repository;
  ref: string;
  gamePath?: string;
  ogmDir?: 'ogm' | undefined;
  tree?: TreeEntry[] | undefined;
}): Promise<string | null | undefined> {
  const target = inventoryPath(options.gamePath, options.ogmDir);
  const file = options.files.find(({ path }) => gameRelative(path, undefined) === target);
  if (options.ogmDir && !file) {
    const entry = options.tree?.find(({ path }) => path === target);
    if (!entry?.sha) return null;
    return (await fetchBlob(options.request, options.repository, entry.sha, target)).content ?? null;
  }
  if (file) return file.status === 'removed' || file.mode === '120000' ? null : (file.content ?? null);
  return readInventory(options.request, options.repository, options.ref, options.gamePath);
}
