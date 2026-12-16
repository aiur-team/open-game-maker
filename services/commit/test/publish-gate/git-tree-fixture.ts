import { execFileSync } from 'node:child_process';

import { localGitEnvironment } from '../../src/boundary/local.js';
import { fakeRequest } from '../helpers.js';

export function readGit(checkout: string, ...args: string[]): Buffer {
  try {
    return execFileSync('git', ['-C', checkout, ...args], {
      env: localGitEnvironment(),
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error(`Cannot read publish fixture Git data (${args[0]})`);
  }
}

/** Give the real hosted gate its normal GitHub tree/blob responses from one local commit. */
export function committedGitTree(checkout: string, ref: string, ...paths: string[]) {
  const sha = readGit(checkout, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).toString().trim();
  const tree = readGit(checkout, 'ls-tree', '-rz', '--full-tree', sha, '--', ...paths)
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [, mode, type, sha, path] = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/u.exec(entry)!;
      return { mode, type, sha, path };
    });
  const { request } = fakeRequest(({ route, parameters }) => {
    if (route.endsWith('/git/commits/{commit_sha}') && parameters.commit_sha === sha) return { tree: { sha } };
    if (route.endsWith('/git/trees/{tree_sha}') && parameters.tree_sha === sha) return { truncated: false, tree };
    const blob = parameters.file_sha;
    if (route.endsWith('/git/blobs/{file_sha}') && typeof blob === 'string' && /^[0-9a-f]{40}$/u.test(blob)) {
      const bytes = readGit(checkout, 'cat-file', 'blob', blob);
      return { content: bytes.toString('base64'), encoding: 'base64', size: bytes.length };
    }
    throw new Error('unexpected hosted gate request');
  });
  return { sha, tree, request };
}
