import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { CommitOp } from '@ogm/contracts';
import { afterEach } from 'vitest';

import { GitHubRequestError } from '../src/github-request.js';
import { executeOperation } from '../src/ops/registry.js';
import type { OperationContext } from '../src/ops/context.js';
import { RealBoundaryGate } from '../src/publish-gate/gate.js';
import type { GameRepository, GitHubRequest } from '../src/types.js';
import { gitRepository } from './git-github.js';
import { contextWith, type Call } from './helpers.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

export type Pull = {
  number: number;
  state: 'open' | 'closed';
  merged: boolean;
  title: string;
  body: string;
  head: { ref: string; sha: string; repo: { id: number } };
  base: { repo: { id: number } };
};
export type Issue = { number: number; title: string; body: string; labels: { name: string }[]; pull_request?: object };
type Check = { id: number; name: string; status: string; conclusion: string | null; output?: { summary?: string } };

const missing = (): never => {
  throw new GitHubRequestError('github request failed', 404);
};

function compared(git: (args: string[]) => string, basehead: string) {
  const [base, head] = basehead.split('...') as [string, string];
  try {
    const [from, to] = [base, head].map((ref) => git(['rev-parse', '--verify', `${ref}^{commit}`]));
    const shared = git(['merge-base', from!, to!]);
    const log = git(['log', '--reverse', '--format=%aI%x09%s', `${shared}..${to}`])
      .split('\n')
      .filter(Boolean);
    const commits = log
      .map((line) => line.split('\t'))
      .map(([date, message]) => ({ commit: { message, author: { date } } }));
    const answer = { merge_base_commit: { sha: shared }, total_commits: commits.length, commits };
    if (from === to) return { ...answer, status: 'identical' };
    return { ...answer, status: shared === from ? 'ahead' : shared === to ? 'behind' : 'diverged' };
  } catch {
    return missing();
  }
}

/** A real git repository with GitHub's pull requests, issues, check runs and source archive on top. */
export function changeRepository(name: string) {
  const directory = mkdtempSync(join(tmpdir(), 'ogm-change-'));
  roots.push(directory);
  const repo = gitRepository(directory);
  repo.git(['init', '-q', '-b', 'main']);
  const raw = (args: string[], input?: Buffer) =>
    execFileSync('git', ['-C', directory, ...args], { input, stdio: ['pipe', 'pipe', 'pipe'] });
  const commit = (files: Record<string, string | Buffer | null>) => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) repo.git(['rm', '-q', path]);
      else {
        mkdirSync(dirname(join(directory, path)), { recursive: true });
        writeFileSync(join(directory, path), content);
      }
    }
    repo.git(['add', '--all']);
    repo.git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'files']);
    return repo.git(['rev-parse', 'HEAD']);
  };
  const pulls: Pull[] = [];
  const issues: Issue[] = [];
  const checks: Check[] = [];
  const calls: Call[] = [];
  const branch = (ref: string) => repo.git(['rev-parse', `refs/heads/${ref}`]);
  const current = (pull: Pull): Pull => ({ ...pull, head: { ...pull.head, sha: branch(pull.head.ref) } });
  const pullOf = (value: unknown) => pulls.find((pull) => pull.number === value) ?? missing();

  const answer = async (route: string, data: Record<string, unknown>): Promise<unknown> => {
    if (route.includes('/compare/')) return compared(repo.git, String(data.basehead));
    switch (route.replace('/repos/{owner}/{repo}/', '')) {
      case 'GET git/blobs/{file_sha}': {
        const content = raw(['cat-file', 'blob', String(data.file_sha)]);
        return { content: content.toString('base64'), encoding: 'base64', size: content.length };
      }
      case 'POST git/blobs':
        return {
          sha: raw(['hash-object', '-w', '--stdin'], Buffer.from(String(data.content), 'base64'))
            .toString()
            .trim(),
        };
      case 'POST git/refs':
        try {
          repo.git(['rev-parse', '--verify', String(data.ref)]);
        } catch {
          break;
        }
        throw new GitHubRequestError('github request failed', 422);
      case 'GET contents/{path}':
        try {
          const bytes = raw(['show', `${String(data.ref)}:${String(data.path)}`]);
          return { content: bytes.toString('base64'), encoding: 'base64' };
        } catch {
          return missing();
        }
      case 'GET tarball/{ref}':
        return new Blob([
          new Uint8Array(raw(['archive', '--format=tar.gz', '--prefix=repo-0/', String(data.ref)])),
        ]).stream();
      case 'GET pulls':
        return pulls.filter((pull) => pull.state === 'open' && `studio:${pull.head.ref}` === data.head).map(current);
      case 'GET pulls/{pull_number}':
        return current(pullOf(data.pull_number));
      case 'POST pulls': {
        const head = { ref: String(data.head), sha: '', repo: { id: 1 } };
        const pull: Pull = {
          number: 101 + pulls.length,
          state: 'open',
          merged: false,
          title: String(data.title),
          body: String(data.body),
          head,
          base: { repo: { id: 1 } },
        };
        pulls.push(pull);
        return current(pull);
      }
      case 'PATCH pulls/{pull_number}':
        return Object.assign(pullOf(data.pull_number), { title: data.title, body: data.body });
      case 'GET issues':
        return issues;
      case 'GET issues/{issue_number}':
        return issues.find((issue) => issue.number === data.issue_number) ?? missing();
      case 'POST issues': {
        const labels = (data.labels as string[]).map((name) => ({ name }));
        issues.push({ number: 101 + pulls.length, title: String(data.title), body: String(data.body), labels });
        return issues.at(-1);
      }
      case 'GET commits/{ref}/check-runs':
        return { total_count: checks.length, check_runs: checks };
    }
    return (await repo.request(route, data)).data;
  };
  const request: GitHubRequest = async <T>(route: string, parameters: Record<string, unknown> = {}) => {
    calls.push({ route, parameters });
    return { data: (await answer(route, parameters)) as T };
  };
  const bytes = (ref: string, path: string) => raw(['show', `${ref}:${path}`]);
  const text = (ref: string, path: string) => bytes(ref, path).toString('utf8');
  return { ...repo, name, request, commit, pulls, issues, checks, calls, branch, bytes, text };
}

export type ChangeRepository = ReturnType<typeof changeRepository>;

/** One game in a repository shared with another game, and one that owns its whole repository. Both pass the real gate. */
export function changeFixture(registryFetch?: typeof fetch) {
  const shared = changeRepository('games');
  const own = changeRepository('harbour');
  const lantern = {
    'gm.manifest.json': '{}\n',
    'package.json': '{ "name": "lantern" }\n',
    'src/main.js': 'one\n',
    'src/old.js': 'old\n',
  };
  const start = {
    shared: shared.commit({
      ...Object.fromEntries(Object.entries(lantern).map(([path, text]) => [`games/lantern/${path}`, text])),
      'games/secret/plan.txt': 'not yours\n',
      'package.json': '{ "name": "root" }\n',
    }),
    own: own.commit({ ...lantern, '.github/workflows/ci.yml': 'name: ci\n' }),
  };
  const at = (name: string, path: string, slug: string): GameRepository => ({
    ...{ owner: 'studio', name, visibility: 'private', path, slug },
  });
  const games: Record<string, GameRepository> = {
    g_lantern: at('games', 'games/lantern', 'lantern'),
    g_secret: at('games', 'games/secret', 'secret'),
    g_harbour: at('harbour', '', 'harbour'),
  };
  const request: GitHubRequest = (route, parameters = {}) =>
    (parameters.repo === 'harbour' ? own : shared).request(route, parameters);
  const base = contextWith(request);
  const gate = new RealBoundaryGate({
    app: base.app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set() },
    registryFetch,
  });
  const context: OperationContext = { ...base, gate, repos: { resolve: async (id) => games[id]! } };
  const run = (op: CommitOp) => executeOperation(op, context);
  return { shared, own, start, context, games, run };
}

export const base64 = (text: string | Buffer) => Buffer.from(text).toString('base64');
