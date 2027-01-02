import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { reviewRepoPath } from './github.js';
import { landing, mergeHead, readPull, ticketRepo, type PullDetail } from './landing.js';
import type { PlayCheck } from './nobody-plays.js';
import type { Promotion } from './promotion-store.js';
import { latestRoundForTicket, type ReviewRound } from './store.js';

// The GitHub side of a creator-edit promotion (#3326): mark its PR ready, merge it once it is green, file repairs.

export type GitHubRequest = (method: string, path: string, body?: unknown) => Promise<unknown>;
export type GmRun = (args: string[], timeoutMs: number) => Promise<{ code: number; stdout: string }>;
export type PromotionContext = {
  deps: AppDeps;
  github: GitHubRequest;
  gm: GmRun;
  plays: PlayCheck;
  now: () => number;
  runs: Map<string, { code?: number }>;
};

/** A step that cannot succeed: the promotion stops here and keeps the previous version live. */
export class StepFailure extends Error {}

const PR_WAIT_MS = 20 * 60_000;
const MERGE_WAIT_MS = 45 * 60_000;
const READY = 'mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}';

export function recordStage(
  ctx: PromotionContext,
  game: GameRow,
  ticket: string,
  stage: 'merged' | 'cdn_verified',
  at: string,
  ref: string,
) {
  const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  ctx.deps.events.emit('turnaround.stage', { repo, ticket: Number(ticket), stage, at, ref });
}

export async function findPull(ctx: PromotionContext, repo: string, owner: string, ticket: string) {
  const head = encodeURIComponent(`${owner}:aiur/${ticket}`);
  const list = (await ctx.github(
    'GET',
    `${reviewRepoPath(repo)}/pulls?state=all&per_page=10&head=${head}`,
  )) as PullDetail[];
  const pull = list.find((row) => row.state === 'open') ?? list.find((row) => row.merged_at);
  return pull ? readPull(ctx, repo, pull.number) : null;
}

/** Where `head` stands from `sha`: `ahead` holds it, `behind` is older, `diverged` is neither; undefined for an unknown commit. */
export async function compare(ctx: PromotionContext, repo: string, sha: string, head: string) {
  if (!/^[a-f0-9]{40}$/u.test(sha) || sha === head) return 'identical';
  // GitHub answers 404 for a commit the branch never received.
  const value = (await ctx.github('GET', `${reviewRepoPath(repo)}/compare/${sha}...${head}`).catch((error: Error) => {
    if (error.message === 'github_review_http_404') return {};
    throw error;
  })) as { status?: string };
  return value.status;
}

/** Whether the PR head carries the commit the creator approved. */
export const contains = async (...look: Parameters<typeof compare>): Promise<boolean> =>
  ['ahead', 'identical'].includes((await compare(...look)) ?? '');

/** Finds the PR that carries the approved commit and marks it ready; `awaitMerge` merges it on green. */
export async function requestMerge(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  const pull = await findPull(ctx, repo, game.githubOwner!, row.ticket);
  if (pull?.state === 'closed' && !pull.merged_at) throw new StepFailure('pr_closed');
  if (!pull || !(await contains(ctx, repo, row.sha, pull.head.sha))) {
    if (ctx.now() - Date.parse(row.stepAt) > PR_WAIT_MS)
      throw new StepFailure(pull ? 'pr_lacks_approved_commit' : 'no_pr');
    return null;
  }
  if (pull.draft) {
    const answer = (await ctx.github('POST', '/graphql', { query: READY, variables: { id: pull.node_id } })) as {
      errors?: unknown[];
    };
    if (answer.errors?.length) throw new Error('github_mark_ready_failed');
  }
  return { step: 'merging', pr: pull.number } satisfies Partial<Promotion>;
}

/** A thumbs up, also one with a note and no further round: that is saved as work to do, which its commit answers. */
export const isSettled = (round: Pick<ReviewRound, 'verdict' | 'reReview' | 'changedPerNotesSha'>) =>
  round.verdict === 'approved' || (round.reReview === false && round.changedPerNotesSha !== null);

export async function awaitMerge(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  let pull = await readPull(ctx, repo, row.pr!);
  // A change from the chat whose worker asks about something more waits for that answer too (#4981).
  const newest = row.jobId && !row.kind ? latestRoundForTicket(ctx.deps.db, row.gameId, row.ticket) : undefined;
  // The worker may be busy with what was sent back, so this is no time the checks need.
  if (newest && newest.id !== row.roundId && !isSettled(newest) && pull.state === 'open') return {};
  const state = await landing(ctx, game, repo, row.ticket, pull);
  // A hold stops the clock too: lifting it lets the merge go on.
  if (state === 'held') return {};
  if (state === 'ready') {
    // Somebody may have pushed something else since the approval.
    if (!(await contains(ctx, repo, row.sha, pull.head.sha))) throw new StepFailure('pr_lacks_approved_commit');
    pull = await mergeHead(ctx, repo, pull);
  }
  if (pull.merged_at && pull.merge_commit_sha) {
    recordStage(ctx, game, row.ticket, 'merged', pull.merged_at, pull.merge_commit_sha);
    return {
      step: 'publishing',
      mergeSha: pull.merge_commit_sha,
      mergedAt: pull.merged_at,
      ...(newest?.verdict === 'approved' && { roundId: newest.id }),
    } satisfies Partial<Promotion>;
  }
  if (pull.state === 'closed') throw new StepFailure('pr_closed');
  if (ctx.now() - Date.parse(row.stepAt) > MERGE_WAIT_MS) throw new StepFailure('merge_timeout');
  return null;
}

/** One repair ticket per game: a later failure comments on it while it is open. */
export async function fileRepair(ctx: PromotionContext, row: Promotion, game: GameRow) {
  // Where the game's tickets are, which for a game in a repository of its own is not where its pull request is.
  const repo = ticketRepo(ctx, game);
  const code = `${game.githubOwner}/${game.githubRepo}`;
  const of = repo.toLowerCase() === code.toLowerCase() ? '' : code;
  const key = `creator-promotion-repair:${game.id}`;
  const known = ctx.deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
  const text = [
    `The ${row.kind ? `first build of ticket #${row.ticket}` : `promotion of ticket #${row.ticket} (review round ${row.roundId})`} failed at **${row.failedStep}**: \`${row.error}\`.`,
    row.failedStep === 'promoting'
      ? `gm promote kept failing for version ${row.version}; prod may or may not serve it: check prod \`GET /internal/promotions\`.`
      : row.kind
        ? 'Its maker still opens the empty starter.'
        : 'Prod still serves the previous version.',
    ...(row.pr ? [`PR: ${of}#${row.pr}`] : []),
    ...(row.mergeSha ? [`Merge: ${row.mergeSha}`] : []),
    ...(row.version ? [`Version: ${row.version}`] : []),
  ].join('\n\n');
  // A number without its repository was filed where the game's code is.
  const [knownRepo, number] = known?.value.includes('#') ? known.value.split('#') : [code, known?.value];
  if (number && knownRepo!.toLowerCase() === repo.toLowerCase()) {
    const issue = (await ctx.github('GET', `${reviewRepoPath(repo)}/issues/${number}`).catch(() => ({}))) as {
      state?: string;
    };
    if (issue.state === 'open') {
      await ctx.github('POST', `${reviewRepoPath(repo)}/issues/${number}/comments`, { body: text });
      return Number(number);
    }
  }
  const created = (await ctx.github('POST', `${reviewRepoPath(repo)}/issues`, {
    title: row.kind
      ? `Repair ${game.slug}: its finished first build did not become the game`
      : `Repair ${game.slug} promotion: an approved edit did not go live`,
    body: text,
    labels: ['bug'],
  })) as { number: number };
  const value = `${repo}#${created.number}`;
  ctx.deps.db
    .insert(schema.appMeta)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
  return created.number;
}
