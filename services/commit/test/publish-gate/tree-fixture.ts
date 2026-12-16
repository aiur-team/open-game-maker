import { createHash } from 'node:crypto';

import type { AssetsLock } from '@ogm/contracts';

import type { GitHubRequest } from '../../src/types.js';
import { fakeRequest } from '../helpers.js';

export function encoded(value: string): { content: string; encoding: 'base64'; size: number } {
  return { content: Buffer.from(value).toString('base64'), encoding: 'base64', size: Buffer.byteLength(value) };
}

export function treeRequest(lockfile: AssetsLock, extraFiles: Record<string, string> = {}): GitHubRequest {
  // Git blob shas name their bytes, and release checks cache blob facts by sha.
  const files = Object.entries({ 'assets.lock.json': JSON.stringify(lockfile), ...extraFiles }).map(
    ([path, content]) => ({
      path,
      blob: encoded(content),
      sha: createHash('sha1').update(content).digest('hex'),
    }),
  );
  return fakeRequest((call) => {
    if (call.route.endsWith('/git/ref/{ref}')) return { object: { sha: 'main-sha' } };
    if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree-sha' } };
    if (call.route.endsWith('/git/trees/{tree_sha}')) {
      return {
        truncated: false,
        tree: files.map(({ path, blob, sha }) => ({ path, mode: '100644', type: 'blob', sha, size: blob.size })),
      };
    }
    if (call.route.endsWith('/git/blobs/{file_sha}')) {
      const file = files.find(({ sha }) => sha === call.parameters.file_sha);
      if (file) return file.blob;
    }
    throw new Error(`unexpected route ${call.route}`);
  }).request;
}
