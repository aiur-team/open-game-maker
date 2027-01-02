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
const HOLD = /^hold|:(?:paused|parked|blocked|error|cancelled)$/iu;
const HANDED_IN = /:(?:ci-wait|human-review|merging)$/iu;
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

/**
 * Whether `pull` may be merged as it is now. `held` when a label on it or its ticket stops it; `handedIn` also asks
 * that its worker has ended, for a build nobody approved.
 */
export async function landing(
  ctx: PromotionContext,
  game: GameRow,
  repo: string,
  ticket: string,
  pull: PullDetail,
  handedIn = false,
): Promise<'ready' | 'held' | 'waiting'> {
  if (pull.state !== 'open' || pull.draft) return 'waiting';
  const issue = (await ctx.github('GET', `${reviewRepoPath(repo)}/issues/${ticket}`)) as {
    state?: string;
    labels?: { name: string }[];
  };
  const own = (issue.labels ?? []).map(({ name }) => name);
  if ([...own, ...(pull.labels ?? []).map(({ name }) => name)].some((name) => HOLD.test(name))) return 'held';
  if (handedIn && (issue.state !== 'open' || !own.some((name) => HANDED_IN.test(name)))) return 'waiting';
  if (handedIn && own.some((name) => WORKING.test(name))) return 'waiting';
  // GitHub works out `mergeable` after the first read, which answers null.
  if (pull.mergeable !== true || pull.base?.ref !== 'main') return 'waiting';
  const shared = Boolean(game.githubPath);
  return (await checksPassed(ctx, repo, pull.head.sha, shared)) ? 'ready' : 'waiting';
}

/** Merges exactly the head that was checked: GitHub refuses when the branch has moved since. */
export async function mergeHead(ctx: PromotionContext, repo: string, pull: PullDetail): Promise<PullDetail> {
  await ctx.github('PUT', `${reviewRepoPath(repo)}/pulls/${pull.number}/merge`, {
    sha: pull.head.sha,
    merge_method: 'merge',
  });
  return readPull(ctx, repo, pull.number);
}
