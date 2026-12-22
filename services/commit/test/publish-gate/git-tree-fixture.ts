import { execFileSync } from 'node:child_process';

import { localGitEnvironment } from '../../src/boundary/local.js';
import { GitHubRequestError } from '../../src/github-request.js';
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
  const tree = readGit(checkout, 'ls-tree', '-rlz', '--full-tree', sha, '--', ...paths)
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [, mode, type, sha, size, path] = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t([\s\S]+)$/u.exec(entry)!;
      return { mode, type, sha, path, ...(size === '-' ? {} : { size: Number(size) }) };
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

/** The same responses for a pull request that takes one local commit to another. */
export function committedPullRequest(checkout: string, base: string, head: string) {
  const from = committedGitTree(checkout, base);
  const to = committedGitTree(checkout, head);
  const raw = readGit(checkout, 'diff', '--raw', '--no-renames', '--no-abbrev', '-z', from.sha, to.sha);
  const files = [...raw.toString('utf8').matchAll(/:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) ([AMDT])\0([^\0]+)\0/gu)].map(
    ([, sha, status, filename]) => ({
      filename,
      sha,
      status: status === 'A' ? 'added' : status === 'D' ? 'removed' : 'modified',
    }),
  );
  const { request, calls } = fakeRequest(async ({ route, parameters }) => {
    if (route.endsWith('/check-runs')) return route.startsWith('GET') ? { check_runs: [] } : {};
    if (route.endsWith('/pulls/{pull_number}/files')) return files;
    if (route.endsWith('/pulls/{pull_number}')) return { base: { sha: from.sha }, head: { sha: to.sha }, draft: false };
    if (route.endsWith('/compare/{basehead}')) return { merge_base_commit: { sha: from.sha } };
    if (route.endsWith('/contents/{path}')) {
      const tree = parameters.ref === from.sha ? from : to;
      const entry = tree.tree.find(({ path }) => path === parameters.path);
      if (!entry) throw new GitHubRequestError('missing', 404);
      return { content: readGit(checkout, 'cat-file', 'blob', entry.sha!).toString('base64'), encoding: 'base64' };
    }
    const fromBase = parameters.commit_sha === from.sha || parameters.tree_sha === from.sha;
    return (await (fromBase ? from : to).request(route, parameters)).data;
  });
  return { headSha: to.sha, request, calls };
}
