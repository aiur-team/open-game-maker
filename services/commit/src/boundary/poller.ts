import type { GitHubApp, Repository } from '../types.js';
import { mapConcurrent } from '../concurrency.js';
import type { ActiveRepository, BoundaryApi } from './api-client.js';
import type { PullSnapshot } from './inputs.js';
import { BoundaryApiError } from './api-client.js';
import { GitHubRequestError } from '../github-request.js';

export type BoundaryGame = { gameId: string; path: string; slug?: string; hostFileGrants?: true };
export type BoundaryCheckRequest = {
  repository: Repository;
  pull: PullSnapshot;
  // Every game that lives in this repository: a pull request is attributed to the one game whose folder it touches.
  games: BoundaryGame[];
};

/** Resolves to 'waiting' for a head whose refusal can still change, so that the poller asks again. */
export type BoundaryCheck = (request: BoundaryCheckRequest) => Promise<unknown>;
type Log = (line: Record<string, unknown>) => void;
type Pull = { number: number; draft: boolean; head: { sha: string } };
const POLL_CONCURRENCY = 4;
const MAX_SEEN_HEADS = 10_000;

// Pull heads this process already checked without error. Its verdict no longer changes, so later polls skip it and
// spend no GitHub requests on it (#2360); a head whose check failed is retried on the next poll.
export class SeenPullHeads {
  readonly #keys = new Set<string>();

  static key(repository: Repository, pull: Pull): string {
    return `${repository.owner}/${repository.name}#${pull.number}@${pull.head.sha}`.toLocaleLowerCase();
  }

  has(repository: Repository, pull: Pull): boolean {
    return this.#keys.has(SeenPullHeads.key(repository, pull));
  }

  add(repository: Repository, pull: Pull): void {
    if (this.#keys.size >= MAX_SEEN_HEADS) this.#keys.clear();
    this.#keys.add(SeenPullHeads.key(repository, pull));
  }
}

function errorDetails(error: unknown): Record<string, unknown> {
  return {
    error: error instanceof Error ? error.name : 'UnknownError',
    ...(error instanceof BoundaryApiError ? { reason: error.reason, status: error.status } : {}),
    ...(error instanceof GitHubRequestError ? { status: error.status } : {}),
  };
}

async function openPulls(app: GitHubApp, repository: Repository): Promise<Pull[]> {
  const github = await app.forOwner(repository.owner);
  const pulls: Pull[] = [];
  for (let page = 1; ; page += 1) {
    const response = await github.request<Pull[]>('GET /repos/{owner}/{repo}/pulls', {
      ...repository,
      repo: repository.name,
      state: 'open',
      per_page: 100,
      page,
    });
    pulls.push(...response.data);
    if (response.data.length < 100) return pulls;
  }
}

function repositoryOf(active: ActiveRepository): Repository {
  return { owner: active.owner, name: active.name, visibility: active.visibility };
}

export function boundaryGame({ gameId, path, slug, hostFileGrants }: ActiveRepository): BoundaryGame {
  return { gameId, path, ...(hostFileGrants === true ? { slug, hostFileGrants } : {}) };
}

// Games share one repository, so the open pull requests of a repository are checked once against all its games.
export function groupActiveRepositories(
  active: ActiveRepository[],
): { repository: Repository; games: BoundaryGame[] }[] {
  const groups = new Map<string, { repository: Repository; games: BoundaryGame[] }>();
  for (const entry of active) {
    const key = `${entry.owner}/${entry.name}`.toLocaleLowerCase();
    const group = groups.get(key) ?? { repository: repositoryOf(entry), games: [] };
    group.games.push(boundaryGame(entry));
    groups.set(key, group);
  }
  return [...groups.values()];
}

export async function runBoundaryPoll(options: {
  api: Pick<BoundaryApi, 'activeRepositories'>;
  app: GitHubApp;
  check: BoundaryCheck;
  log: Log;
  seen?: SeenPullHeads;
}): Promise<void> {
  const groups = groupActiveRepositories(await options.api.activeRepositories());
  await mapConcurrent(groups, POLL_CONCURRENCY, async ({ repository, games }) => {
    try {
      const pulls = await openPulls(options.app, repository);
      await mapConcurrent(pulls, POLL_CONCURRENCY, async (pull) => {
        if (options.seen?.has(repository, pull) === true) return;

        try {
          const result = await options.check({
            repository,
            pull: { number: pull.number, draft: pull.draft, headSha: pull.head.sha },
            games,
          });
          if (result !== 'waiting') options.seen?.add(repository, pull);
        } catch (error) {
          options.log({
            event: 'boundary-poll-error',
            repo: `${repository.owner}/${repository.name}`,
            pull: pull.number,
            ...errorDetails(error),
          });
        }
      });
    } catch (error) {
      options.log({
        event: 'boundary-poll-error',
        repo: `${repository.owner}/${repository.name}`,
        ...errorDetails(error),
      });
    }
  });
}

export function startBoundaryPoller(options: {
  api: Pick<BoundaryApi, 'activeRepositories'>;
  app: GitHubApp;
  check: BoundaryCheck;
  log: Log;
  intervalMs?: number;
}): { stop(): void } {
  let running = false;
  const seen = new SeenPullHeads();
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runBoundaryPoll({ ...options, seen });
    } catch (error) {
      options.log({
        event: 'boundary-poll-error',
        ...errorDetails(error),
      });
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), options.intervalMs ?? 60_000);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
