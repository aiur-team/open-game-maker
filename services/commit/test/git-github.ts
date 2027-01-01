import { execFileSync } from 'node:child_process';

import { GitHubRequestError } from '../src/github-request.js';
import type { GitHubRequest } from '../src/types.js';

const missing = (message: string): never => {
  throw new GitHubRequestError(message, 404);
};

export type GitRepository = {
  directory: string;
  git: (args: string[], input?: string) => string;
  request: GitHubRequest;
};

function commands(directory: string) {
  const run = (args: string[], input?: string, env: Record<string, string> = {}) =>
    execFileSync('git', ['-C', directory, ...args], {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      input: input ?? '',
      env: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...env },
    });
  const git = (args: string[], input?: string) => run(args, input).trim();
  const has = (sha: string, type: string) => {
    try {
      return git(['cat-file', '-t', sha]) === type;
    } catch {
      return false;
    }
  };
  const at = (ref: string) => {
    try {
      return git(['rev-parse', '--verify', ref]);
    } catch {
      return missing('Not Found');
    }
  };
  const commit = (sha: string) => {
    const [name, message, tree, parents] = git(['log', '-1', '--format=%an%x00%B%x00%T%x00%P', sha]).split('\0');
    const above = parents!.split(' ').filter(Boolean);
    return { sha, tree: { sha: tree }, message, author: { name }, parents: above.map((sha) => ({ sha })) };
  };
  const remove = (ref: string) => {
    git(['update-ref', '-d', ref, at(ref)]);
    return {};
  };
  return { run, git, has, at, commit, remove };
}

/**
 * GitHub's git routes over a real local repository. Unlike the in-memory `FixtureRepository`, commit ids and trees are
 * git's own, so two repositories share a file's id and never a commit's.
 */
export function gitRepository(directory: string): GitRepository {
  const { run, git, has, at, commit, remove } = commands(directory);

  const createTree = (base: string | undefined, entries: Record<string, string | null>[]) => {
    const index = { GIT_INDEX_FILE: `${directory}/.git/github-index` };
    run(base ? ['read-tree', base] : ['read-tree', '--empty'], undefined, index);
    const lines = entries.map(({ path, mode, sha, content }) => {
      if (content !== undefined) return `${mode} ${git(['hash-object', '-w', '--stdin'], content!)}\t${path}`;
      if (sha === null) return `0 ${'0'.repeat(40)}\t${path}`;
      if (!has(sha!, 'blob')) throw new GitHubRequestError('tree.sha is not a valid blob', 422);
      return `${mode} ${sha}\t${path}`;
    });
    run(['update-index', '--index-info'], lines.map((line) => `${line}\n`).join(''), index);
    return { sha: run(['write-tree'], undefined, index).trim() };
  };

  const readTree = (sha: string) => {
    const lines = git(['ls-tree', '-r', '-l', '--full-tree', sha]).split('\n').filter(Boolean);
    const tree = lines.map((line) => {
      const [, mode, type, blob, size, path] = /^(\d+) (\w+) (\w+) +(\d+)\t(.+)$/u.exec(line)!;
      return { mode, type, sha: blob, size: Number(size), path };
    });
    return { tree, truncated: false };
  };

  const createCommit = (data: Record<string, unknown>) => {
    const { name, email } = data.author as { name: string; email: string };
    const parents = (data.parents as string[]).flatMap((parent) => ['-p', parent]);
    const identity = ['-c', `user.name=${name}`, '-c', `user.email=${email}`];
    return { sha: git([...identity, 'commit-tree', String(data.tree), ...parents, '-m', String(data.message)]) };
  };

  const moveRef = (ref: string, sha: string, force: boolean) => {
    if (!force)
      try {
        git(['merge-base', '--is-ancestor', ref, sha]);
      } catch {
        throw new GitHubRequestError('Update is not a fast forward', 422);
      }
    git(['update-ref', ref, sha]);
    return {};
  };

  const answer = (route: string, data: Record<string, unknown>): unknown => {
    const text = (name: string) => String(data[name]);
    switch (route.replace('/repos/{owner}/{repo}/', '')) {
      case 'GET git/ref/{ref}':
        return { object: { sha: at(`refs/${text('ref')}`), type: 'commit' } };
      case 'GET git/commits/{commit_sha}': {
        const sha = text('commit_sha');
        return has(sha, 'commit') ? commit(sha) : missing('No commit found');
      }
      case 'GET git/trees/{tree_sha}':
        return readTree(text('tree_sha'));
      case 'GET git/blobs/{file_sha}': {
        const sha = text('file_sha');
        if (!has(sha, 'blob')) return missing('No blob found');
        const content = Buffer.from(run(['cat-file', 'blob', sha])).toString('base64');
        return { content, encoding: 'base64' };
      }
      case 'POST git/blobs':
        return {
          sha: git(['hash-object', '-w', '--stdin'], Buffer.from(text('content'), 'base64').toString('utf8')),
        };
      case 'POST git/trees':
        return createTree(data.base_tree as string | undefined, data.tree as Record<string, string | null>[]);
      case 'POST git/commits':
        return createCommit(data);
      case 'PATCH git/refs/{ref}':
        return moveRef(`refs/${text('ref')}`, text('sha'), data.force === true);
      case 'POST git/tags':
        if (!has(text('object'), 'commit')) throw new GitHubRequestError('object does not exist', 422);
        return {
          sha: git(
            ['mktag'],
            `object ${text('object')}\ntype commit\ntag ${text('tag')}\ntagger Bot <bot@example.invalid> 0 +0000\n\n${text('message')}\n`,
          ),
        };
      case 'POST git/refs':
        git(['update-ref', text('ref'), text('sha')]);
        return {};
      case 'DELETE git/refs/{ref}':
        return remove(`refs/${text('ref')}`);
      case 'POST labels':
        return {};
      case 'POST pulls':
        git(['update-ref', 'refs/pull/1', git(['rev-parse', `refs/heads/${text('head')}`])]);
        return { number: 1, title: text('title') };
      case 'PUT pulls/{pull_number}/merge':
        git(['update-ref', 'refs/heads/main', 'refs/pull/1']);
        return { merged: true, message: 'merged', sha: git(['rev-parse', 'refs/pull/1']) };
      default:
        return missing(`unrouted ${route}`);
    }
  };
  const request: GitHubRequest = async <T>(route: string, parameters: Record<string, unknown> = {}) => ({
    data: answer(route, parameters) as T,
  });
  return { directory, git, request };
}
