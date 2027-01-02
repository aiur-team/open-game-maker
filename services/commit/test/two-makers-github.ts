import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import type { Place } from '../src/copy-history.js';
import { GitHubRequestError } from '../src/github-request.js';
import type { GitHubApp, GitHubRequest } from '../src/types.js';
import { changeRepository, type ChangeRepository } from './change-fixture.js';

export const ACCOUNT = 'studio';
export const STUDIO = { name: 'ogm-app[bot]', email: 'ogm-app[bot]@users.noreply.github.com' };
const PERSON = { name: 'Robin Example', email: 'robin@example.invalid' };
const as = ({ name, email }: typeof STUDIO) => ['-c', `user.name=${name}`, '-c', `user.email=${email}`];

type Held = ChangeRepository & { id: number; description: string | null; archived: boolean; actions: boolean };

/** A repository as GitHub describes it. */
const view = ({ id, name, description, archived }: Held) => ({
  ...{ id, full_name: `${ACCOUNT}/${name}`, description, archived },
  ...{ private: true, fork: false, default_branch: 'main' },
});

/** What somebody pushes with git of their own. */
function pushTo(directory: string, files: Record<string, string>, by: typeof STUDIO): string {
  const clone = testTempDir('ogm-two-makers-push-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('clone', '-q', directory, '.');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(clone, path)), { recursive: true });
    writeFileSync(join(clone, path), content);
  }
  git('add', '--all');
  git(...as(by), 'commit', '-qm', `push: ${Object.keys(files).join(', ')}`);
  git('push', '-q', 'origin', 'main');
  return git('rev-parse', 'HEAD');
}

/** One GitHub account on this machine: `changeRepository` for each repository, and the routes that make a new one. */
export function localGitHub() {
  const held = new Map<string, Held>();
  const at = (name: string): Held => {
    const found = held.get(name);
    if (!found) throw new GitHubRequestError('missing', 404);
    return found;
  };
  const add = (name: string, description: string | null = null): Held => {
    const repository = changeRepository(name);
    repository.commit({ 'README.md': `${name}\n` });
    repository.git(['config', 'core.bare', 'true']);
    const made = { ...repository, id: held.size + 1, description, archived: false, actions: true };
    held.set(name, made);
    return made;
  };
  const answer = async (route: string, data: Record<string, unknown>): Promise<unknown> => {
    if (route === 'POST /orgs/{org}/repos') {
      const name = String(data.name);
      if (held.has(name)) throw new GitHubRequestError('repository name already exists', 422);
      return view(add(name, String(data.description)));
    }
    const repository = at(String(data.repo));
    switch (route.replace('/repos/{owner}/{repo}', '')) {
      case 'GET ':
        return view(repository);
      case 'PATCH ':
        repository.archived = data.archived === true;
        return view(repository);
      case 'GET /actions/permissions':
        return { enabled: repository.actions };
      case 'PUT /actions/permissions':
        repository.actions = data.enabled === true;
        return {};
      case 'GET /commits':
        return repository
          .git(['log', '--format=%H%x00%B%x01', String(data.sha)])
          .split('\x01')
          .filter((entry) => entry.trim())
          .map((entry) => entry.trim().split('\0'))
          .map(([sha, message]) => ({ sha, commit: { message } }));
      default:
        return (await repository.request(route, data)).data;
    }
  };
  const request: GitHubRequest = async <T>(route: string, data: Record<string, unknown> = {}) => ({
    data: (await answer(route, data)) as T,
  });
  const app: GitHubApp = {
    forOwner: async () => ({ accountType: 'Organization', request }),
    identity: async () => STUDIO,
    administers: async () => true,
  };
  /** Every git command of the service goes to a folder here. */
  const url = ({ owner, name }: Place): string => {
    if (owner !== ACCOUNT) throw new Error(`${owner}/${name} is not on this machine`);
    return at(name).directory;
  };

  const push = (name: string, files: Record<string, string>, by: 'studio' | 'person') =>
    pushTo(at(name).directory, files, by === 'studio' ? STUDIO : PERSON);
  /** The game's first commit, with nothing of the one that GitHub made. */
  const start = (name: string, files: Record<string, string>): string => {
    const repository = add(name);
    push(name, files, 'studio');
    const tree = repository.git(['rev-parse', 'main^{tree}']);
    const sha = repository.git([...as(STUDIO), 'commit-tree', tree, '-m', `chore: add game ${name}`]);
    repository.git(['update-ref', 'refs/heads/main', sha]);
    return sha;
  };
  /** The merge button of a pull request. */
  const mergePull = (name: string, number: number): string => {
    const { git, pulls } = at(name);
    const pull = pulls.find((each) => each.number === number)!;
    const tree = git(['merge-tree', '--write-tree', 'main', pull.head.ref]);
    const parents = ['main', pull.head.ref].flatMap((ref) => ['-p', git(['rev-parse', ref])]);
    const sha = git([...as(STUDIO), 'commit-tree', tree, ...parents, '-m', `Merge #${number}`]);
    git(['update-ref', 'refs/heads/main', sha]);
    Object.assign(pull, { state: 'closed', merged: true });
    return sha;
  };
  const names = () => [...held.keys()];
  const holds = (name: string, sha: string): boolean => {
    try {
      return at(name).git(['cat-file', '-t', sha]) === 'commit';
    } catch {
      return false;
    }
  };
  return { app, url, at, names, holds, start, push, mergePull };
}

export type LocalGitHub = ReturnType<typeof localGitHub>;
