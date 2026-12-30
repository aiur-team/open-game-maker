import { createHash } from 'node:crypto';

import { normalizeCommitPath } from '../paths.js';
import type { GitHubIdentity, GitHubRequest } from '../types.js';

// `120000` is a symlink whose content is its target; `100755` an executable.
export type ContentFile = { path: string; content: string; mode?: '100644' | '100755' | '120000' };

export async function createTreeFromFiles(
  request: GitHubRequest,
  repo: { owner: string; name: string },
  files: ContentFile[],
  baseTree?: string,
): Promise<string> {
  // Nothing differs from the base, such as a value set back to what is there already.
  if (files.length === 0 && baseTree !== undefined) return baseTree;
  const tree = files.map((file) => ({
    path: normalizeCommitPath(file.path),
    mode: file.mode ?? '100644',
    type: 'blob' as const,
    content: file.content,
  }));
  const response = await request<{ sha: string }>('POST /repos/{owner}/{repo}/git/trees', {
    owner: repo.owner,
    repo: repo.name,
    ...(baseTree === undefined ? {} : { base_tree: baseTree }),
    tree,
  });
  return response.data.sha;
}

/** The id git gives a file with these bytes. */
export const gitBlobSha = (bytes: Buffer): string =>
  createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

export type TreeEntry = { path: string; mode: string; type: 'blob' | 'commit'; sha: string | null };
export type InlineEntry = { path: string; mode: string; type: 'blob'; content: string };

// A tree built from blobs that already exist in the repository: copying or restoring a folder moves no bytes.
// A `null` sha deletes that path from the base tree, which is how a folder is replaced in one commit.
export async function createTree(
  request: GitHubRequest,
  repo: { owner: string; name: string },
  entries: (TreeEntry | InlineEntry)[],
  baseTree?: string,
): Promise<string> {
  const tree = entries.map((entry) => ({
    path: normalizeCommitPath(entry.path),
    mode: entry.mode,
    type: entry.type,
    ...('content' in entry ? { content: entry.content } : { sha: entry.sha }),
  }));
  const response = await request<{ sha: string }>('POST /repos/{owner}/{repo}/git/trees', {
    owner: repo.owner,
    repo: repo.name,
    ...(baseTree === undefined ? {} : { base_tree: baseTree }),
    tree,
  });
  return response.data.sha;
}

export async function createCommit(
  request: GitHubRequest,
  repo: { owner: string; name: string },
  message: string,
  tree: string,
  identity: GitHubIdentity,
  parents: string[] = [],
): Promise<string> {
  const response = await request<{ sha: string }>('POST /repos/{owner}/{repo}/git/commits', {
    owner: repo.owner,
    repo: repo.name,
    message,
    tree,
    parents,
    author: identity,
    committer: identity,
  });
  return response.data.sha;
}

export async function readText(
  request: GitHubRequest,
  repository: { owner: string; name: string },
  sha: string,
): Promise<string> {
  const blob = await request<{ content: string }>('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
    owner: repository.owner,
    repo: repository.name,
    file_sha: sha,
  });
  return Buffer.from(blob.data.content, 'base64').toString('utf8');
}
