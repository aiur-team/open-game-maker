import { createHash } from 'node:crypto';

import { GitHubRequestError } from '../src/github-request.js';
import type { GitHubRequest } from '../src/types.js';

type Commit = { sha: string; message: string; tree: string; parents: string[] };
export type FakeRepository = {
  id: number;
  name: string;
  description: string | null;
  private: boolean;
  fork: boolean;
  archived: boolean;
  default_branch: string;
  refs: Map<string, string>;
  commits: Map<string, Commit>;
  trees: Map<string, Record<string, unknown>[]>;
  blobs: Map<string, Buffer>;
  labels: Set<string>;
  /** Whether workflows may run. */
  actions: boolean;
  /** Who was let in, and how far. */
  collaborators: Map<string, string>;
};

export class Killed extends Error {}

/** One GitHub account in memory: enough of its REST API to create repositories, and a way to stop at any request. */
export class AccountGitHub {
  readonly repositories: FakeRepository[] = [];
  readonly calls: { as: string; route: string; name?: string }[] = [];
  /** Repositories whose first commit is on another branch, as an account's own setting can say. */
  initialBranch = 'main';
  /** Stops the service at this write or read, before GitHub handles it or after. */
  kill: { at: number; when: 'before' | 'after' } | undefined;
  /** What GitHub answers for repositories of other accounts, by `owner/name`, and the newest commit of each. */
  readonly others = new Map<string, { view: object; head?: string }>();
  /** Names GitHub says are taken without showing the repository. */
  readonly hidden = new Set<string>();
  /** Set when the organization decides whether workflows run, and GitHub refuses to change it with this status. */
  actionsPolicy: { enabled: boolean; status: number } | undefined;
  #handled = 0;

  constructor(readonly owner: string) {}

  add(name: string, fields: Partial<FakeRepository> = {}): FakeRepository {
    const repository: FakeRepository = {
      id: this.repositories.length + 1,
      name,
      description: null,
      private: true,
      fork: false,
      archived: false,
      default_branch: this.initialBranch,
      refs: new Map(),
      commits: new Map(),
      trees: new Map(),
      blobs: new Map(),
      labels: new Set(),
      actions: this.actionsPolicy?.enabled ?? true,
      collaborators: new Map(),
      ...fields,
    };
    const sha = this.#commit(repository, { message: 'Initial commit', tree: 'initial', parents: [] });
    repository.refs.set(repository.default_branch, sha);
    this.repositories.push(repository);
    return repository;
  }

  get(name: string): FakeRepository | undefined {
    return this.repositories.find((repository) => repository.name.toLowerCase() === name.toLowerCase());
  }

  /** The file contents on a branch, by path. */
  files(name: string, branch = 'main'): Map<string, Buffer> {
    const repository = this.get(name)!;
    const { tree } = repository.commits.get(repository.refs.get(branch)!)!;
    return new Map(
      (repository.trees.get(tree) ?? []).map((entry) => [
        String(entry.path),
        typeof entry.content === 'string' ? Buffer.from(entry.content) : repository.blobs.get(String(entry.sha))!,
      ]),
    );
  }

  restart(): void {
    this.#handled = 0;
    this.kill = undefined;
  }

  as(credential: string): GitHubRequest {
    return async <T>(route: string, parameters: Record<string, unknown> = {}) => {
      this.calls.push({ as: credential, route, name: String(parameters.repo ?? parameters.name) });
      const at = this.#handled++;
      if (this.kill?.at === at && this.kill.when === 'before') throw new Killed();
      try {
        return { data: structuredClone(this.#answer(route, parameters) as T) };
      } finally {
        // eslint-disable-next-line no-unsafe-finally -- a killed service hears no answer, a refusal included
        if (this.kill?.at === at) throw new Killed();
      }
    };
  }

  #commit(repository: FakeRepository, commit: Omit<Commit, 'sha'>): string {
    const sha = createHash('sha1')
      .update(JSON.stringify([repository.commits.size, commit]))
      .digest('hex');
    repository.commits.set(sha, { sha, ...commit });
    return sha;
  }

  #create(data: Record<string, unknown>) {
    const name = String(data.name);
    if (this.get(name) || this.hidden.has(name)) throw new GitHubRequestError('repository name already exists', 422);
    return this.#view(this.add(name, { description: String(data.description), private: data.private === true }));
  }

  #view({ id, name, description, private: isPrivate, fork, archived, default_branch }: FakeRepository) {
    return {
      id,
      full_name: `${this.owner}/${name}`,
      description,
      private: isPrivate,
      fork,
      archived,
      default_branch,
    };
  }

  #answer(route: string, data: Record<string, unknown>): unknown {
    const text = (name: string) => String(data[name]);
    if (route === 'GET /user') return { login: this.owner };
    if (route === 'POST /user/repos' || route === 'POST /orgs/{org}/repos') return this.#create(data);
    const other = this.others.get(`${text('owner')}/${text('repo')}`.toLowerCase());
    if (other && route === 'GET /repos/{owner}/{repo}') return other.view;
    if (other && route === 'GET /repos/{owner}/{repo}/commits/{ref}') {
      if (!other.head) throw new GitHubRequestError('empty', 409);
      return { sha: other.head };
    }
    const repository = this.get(text('repo'));
    if (!repository) throw new GitHubRequestError('missing', 404);
    if (route === 'GET /repos/{owner}/{repo}') return this.#view(repository);
    if (route === 'PATCH /repos/{owner}/{repo}') {
      repository.archived = data.archived === true;
      return this.#view(repository);
    }
    switch (route.replace('/repos/{owner}/{repo}/', '')) {
      case 'POST branches/{branch}/rename': {
        repository.refs.set(text('new_name'), repository.refs.get(text('branch'))!);
        repository.refs.delete(text('branch'));
        repository.default_branch = text('new_name');
        return {};
      }
      case 'GET commits': {
        const history: unknown[] = [];
        let sha = repository.refs.get(text('sha'));
        if (!sha) throw new GitHubRequestError('missing', 404);
        while (sha) {
          const commit: Commit = repository.commits.get(sha)!;
          history.push({ sha, commit: { message: commit.message } });
          sha = commit.parents[0];
        }
        return history;
      }
      case 'POST git/blobs': {
        const content = Buffer.from(text('content'), 'base64');
        const sha = createHash('sha1').update(content).digest('hex');
        repository.blobs.set(sha, content);
        return { sha };
      }
      case 'POST git/trees': {
        const sha = createHash('sha1').update(JSON.stringify(data.tree)).digest('hex');
        repository.trees.set(sha, data.tree as Record<string, unknown>[]);
        return { sha };
      }
      case 'GET actions/permissions':
        return { enabled: repository.actions };
      case 'PUT actions/permissions':
        if (this.actionsPolicy) throw new GitHubRequestError('github request failed', this.actionsPolicy.status);
        repository.actions = data.enabled === true;
        return undefined;
      case 'PUT collaborators/{username}':
        repository.collaborators.set(text('username'), text('permission'));
        return {};
      case 'GET git/commits/{commit_sha}': {
        const commit = repository.commits.get(text('commit_sha'));
        if (!commit) throw new GitHubRequestError('missing', 404);
        return { tree: { sha: commit.tree } };
      }
      case 'POST git/commits':
        return {
          sha: this.#commit(repository, {
            message: text('message'),
            tree: text('tree'),
            parents: data.parents as string[],
          }),
        };
      case 'PATCH git/refs/{ref}': {
        const branch = text('ref').replace('heads/', '');
        const next = repository.commits.get(text('sha'))!;
        if (
          data.force !== true &&
          next.parents[0] !== repository.refs.get(branch) &&
          next.sha !== repository.refs.get(branch)
        )
          throw new GitHubRequestError('reference update failed', 422);
        repository.refs.set(branch, next.sha);
        return {};
      }
      case 'POST labels':
        if (repository.labels.has(text('name'))) throw new GitHubRequestError('exists', 422);
        repository.labels.add(text('name'));
        return {};
      default:
        throw new Error(`unrouted ${route}`);
    }
  }
}
