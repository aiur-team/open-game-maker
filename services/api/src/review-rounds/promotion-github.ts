import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { reviewRepoPath } from './github.js';
import type { Promotion } from './promotion-store.js';

// The GitHub side of a creator-edit promotion (#3326): ask the merge path for the merge, wait for it, file repairs.

export type GitHubRequest = (method: string, path: string, body?: unknown) => Promise<unknown>;
export type GmRun = (args: string[], timeoutMs: number) => Promise<{ code: number; stdout: string }>;
export type PromotionContext = { deps: AppDeps; github: GitHubRequest; gm: GmRun; now: () => number };
type Pull = { number: number; state: string; draft?: boolean; node_id: string; merged_at: string | null };
type PullDetail = Pull & { head: { sha: string }; merge_commit_sha: string | null };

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

async function findPull(ctx: PromotionContext, repo: string, owner: string, ticket: string) {
  const head = encodeURIComponent(`${owner}:aiur/${ticket}`);
  const list = (await ctx.github('GET', `${reviewRepoPath(repo)}/pulls?state=all&per_page=10&head=${head}`)) as Pull[];
  const pull = list.find((row) => row.state === 'open') ?? list.find((row) => row.merged_at);
  return pull ? ((await ctx.github('GET', `${reviewRepoPath(repo)}/pulls/${pull.number}`)) as PullDetail) : null;
}

/** Whether the PR head carries the commit the creator approved. */
async function contains(ctx: PromotionContext, repo: string, sha: string, head: string): Promise<boolean> {
  if (!/^[a-f0-9]{40}$/u.test(sha) || sha === head) return true;
  // GitHub answers 404 for a commit the branch never received.
  const value = (await ctx.github('GET', `${reviewRepoPath(repo)}/compare/${sha}...${head}`).catch((error: Error) => {
    if (error.message === 'github_review_http_404') return {};
    throw error;
  })) as { status?: string };
  return value.status === 'ahead' || value.status === 'identical';
}

/** og-batch merges every ready (non-draft) game PR on green per-game CI, so marking it ready requests the merge. */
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

export async function awaitMerge(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  const pull = (await ctx.github('GET', `${reviewRepoPath(repo)}/pulls/${row.pr}`)) as PullDetail;
  if (pull.merged_at && pull.merge_commit_sha) {
    recordStage(ctx, game, row.ticket, 'merged', pull.merged_at, pull.merge_commit_sha);
    return { step: 'publishing', mergeSha: pull.merge_commit_sha } satisfies Partial<Promotion>;
  }
  if (pull.state === 'closed') throw new StepFailure('pr_closed');
  if (ctx.now() - Date.parse(row.stepAt) > MERGE_WAIT_MS) throw new StepFailure('merge_timeout');
  return null;
}

/** One repair ticket per game: a later failure comments on it while it is open. */
export async function fileRepair(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  const key = `creator-promotion-repair:${game.id}`;
  const known = ctx.deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
  const text = [
    `The promotion of ticket #${row.ticket} (review round ${row.roundId}) failed at **${row.failedStep}**: \`${row.error}\`.`,
    row.failedStep === 'promoting'
      ? `gm promote kept failing for version ${row.version}; prod may or may not serve it: check prod \`GET /internal/promotions\`.`
      : 'Prod still serves the previous version.',
    ...(row.pr ? [`PR: #${row.pr}`] : []),
    ...(row.mergeSha ? [`Merge: ${row.mergeSha}`] : []),
    ...(row.version ? [`Version: ${row.version}`] : []),
  ].join('\n\n');
  if (known) {
    const issue = (await ctx.github('GET', `${reviewRepoPath(repo)}/issues/${known.value}`).catch(() => ({}))) as {
      state?: string;
    };
    if (issue.state === 'open') {
      await ctx.github('POST', `${reviewRepoPath(repo)}/issues/${known.value}/comments`, { body: text });
      return Number(known.value);
    }
  }
  const created = (await ctx.github('POST', `${reviewRepoPath(repo)}/issues`, {
    title: `Repair ${game.slug} promotion: an approved edit did not go live`,
    body: text,
    labels: ['bug'],
  })) as { number: number };
  const value = String(created.number);
  ctx.deps.db
    .insert(schema.appMeta)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
  return created.number;
}
