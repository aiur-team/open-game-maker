import { ticketHome } from '@ogm/builder';

import type { GameRow } from '../games/games.js';
import { reviewRepoPath } from './github.js';
import type { PromotionContext } from './promotion-github.js';

// When a pull request may be merged without a person (#5211): open, no conflict, no hold, every check green on its head.

export type PullDetail = {
  number: number;
  state: string;
  draft?: boolean;
  node_id: string;
  merged_at: string | null;
  merge_commit_sha: string | null;
  mergeable?: boolean | null;
  head: { sha: string };
  base?: { ref: string };
  labels?: { name: string }[];
};
type CheckRun = { id: number; name: string; status: string; conclusion: string | null };

const PASSED = new Set(['success', 'neutral', 'skipped']);
const HOLD = /^hold|:paused$/iu;
const STOPPED = /:(?:parked|blocked|error|cancelled)$/iu;
export const HANDED_IN = /:(?:ci-wait|human-review|merging)$/iu;
const MAX_FILE_PAGES = 30;
const WORKING = /:(?:todo|queued|in-progress|rework)$/iu;

export const readPull = async (ctx: PromotionContext, repo: string, number: number) =>
  (await ctx.github('GET', `${reviewRepoPath(repo)}/pulls/${number}`)) as PullDetail;

/** `required` ran and passed on this commit, and so did the boundary check where games share a repository. */
async function checksPassed(ctx: PromotionContext, repo: string, sha: string, shared: boolean): Promise<boolean> {
  const { check_runs: runs } = (await ctx.github(
    'GET',
    `${reviewRepoPath(repo)}/commits/${sha}/check-runs?per_page=100`,
  )) as { check_runs: CheckRun[] };
  const latest = new Map<string, CheckRun>();
  for (const run of [...runs].sort((left, right) => left.id - right.id)) latest.set(run.name, run);
  return (
    ['required', ...(shared ? ['ogm/boundary'] : [])].every((name) => latest.get(name)?.conclusion === 'success') &&
    [...latest.values()].every((run) => run.status === 'completed' && PASSED.has(run.conclusion ?? ''))
  );
}

/** Every changed file is the game's own: `ogm/boundary` also passes a change that sits whole in another game's folder. */
async function ownFiles(ctx: PromotionContext, game: GameRow, repo: string, number: number): Promise<boolean> {
  for (let page = 1; page <= MAX_FILE_PAGES; page++) {
    const files = (await ctx.github(
      'GET',
      `${reviewRepoPath(repo)}/pulls/${number}/files?per_page=100&page=${page}`,
    )) as { filename: string; previous_filename?: string }[];
    const names = files.flatMap((file) => [file.filename, file.previous_filename ?? file.filename]);
    if (names.some((name) => name !== 'pnpm-lock.yaml' && !name.startsWith(`${game.githubPath}/`))) return false;
    if (files.length < 100) return true;
  }
  return false;
}

/** The repository that holds the game's tickets: a game in a repository of its own has them in the instance's. */
export const ticketRepo = ({ deps }: PromotionContext, game: GameRow) =>
  ticketHome(game, `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`).repo!;

/**
 * Whether `pull` may be merged as it is now. `held` when somebody put a hold on it or its ticket; `unknown` while
 * GitHub works out whether it conflicts. `handedIn` also asks that its worker handed it in, for a build nobody approved.
 */
export async function landing(
  ctx: PromotionContext,
  game: GameRow,
  repo: string,
  ticket: string,
  pull: PullDetail,
  handedIn = false,
): Promise<'ready' | 'held' | 'waiting' | 'unknown'> {
  if (pull.state !== 'open' || pull.draft) return 'waiting';
  const home = ticketRepo(ctx, game);
  const issue = (await ctx.github('GET', `${reviewRepoPath(home)}/issues/${ticket}`)) as {
    state?: string;
    labels?: { name: string }[];
  };
  const own = (issue.labels ?? []).map(({ name }) => name);
  const all = [...own, ...(pull.labels ?? []).map(({ name }) => name)];
  if (all.some((name) => HOLD.test(name))) return 'held';
  if (all.some((name) => STOPPED.test(name)) || own.some((name) => WORKING.test(name))) return 'waiting';
  if (handedIn && (issue.state !== 'open' || !own.some((name) => HANDED_IN.test(name)))) return 'waiting';
  // The fleet labels a ready pull request `ci-wait` on each new push, also while its worker is still at it.
  if (await ctx.deps.registry.workerBusy?.({ repo: home, issue: Number(ticket) })) return 'waiting';
  if (pull.mergeable == null) return 'unknown';
  if (!pull.mergeable || pull.base?.ref !== 'main') return 'waiting';
  const shared = Boolean(game.githubPath);
  if (!(await checksPassed(ctx, repo, pull.head.sha, shared))) return 'waiting';
  return !shared || (await ownFiles(ctx, game, repo, pull.number)) ? 'ready' : 'waiting';
}

/** Merges exactly the head that was checked: GitHub refuses when the branch has moved since. */
export async function mergeHead(ctx: PromotionContext, repo: string, pull: PullDetail): Promise<PullDetail> {
  await ctx.github('PUT', `${reviewRepoPath(repo)}/pulls/${pull.number}/merge`, {
    sha: pull.head.sha,
    merge_method: 'merge',
  });
  return readPull(ctx, repo, pull.number);
}
