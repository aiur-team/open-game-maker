import { schema } from '@ogm/db';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { recordServedBuild } from '../builds/newer-build.js';
import type { GameRow } from '../games/games.js';
import { gameMediaBuilds } from '../games/media.js';
import { servedAfterMerge } from '../jobs/served-proof.js';
import { reviewRepoPath } from './github.js';
import { landing, mergeHead, readPull } from './landing.js';
import { findPull, recordStage, StepFailure, type PromotionContext } from './promotion-github.js';
import { addPromotion, dropPromotion, readPromotion, type Promotion } from './promotion-store.js';

// A new game's finished first build becomes the game its maker opens (#5211): merge its exact green head, then publish
// it to the game's own draft. Nothing goes to players, so nobody approves it.

const LOOK_MS = 60_000;
const BUILD_LOOK_MS = 5_000;
const RETRY_MS = 20 * 60_000;
/** The host's publish command answers this when another publish of the game ran meanwhile: look again. */
const LOOK_AGAIN = 75;

/** First builds still being worked, or handed in, of games only their maker can open. */
function openFirstBuilds({ deps }: PromotionContext) {
  const { jobs, games } = schema;
  return deps.db
    .select({ jobId: jobs.id, issue: jobs.aiurIssueNumber, game: games })
    .from(jobs)
    .innerJoin(games, eq(games.id, jobs.gameId))
    .where(
      and(
        inArray(jobs.state, ['filed', 'running']),
        eq(games.visibility, 'private'),
        sql`substr(${jobs.idempotencyKey}, 1, 8) = 'planner:'`,
        sql`json_valid(${jobs.plan}) AND json_extract(${jobs.plan}, '$._firstPlayable') = 1`,
      ),
    )
    .all()
    .flatMap(({ jobId, issue, game }) =>
      issue !== null && game.slug && game.githubOwner && game.githubRepo
        ? [{ jobId, ticket: String(issue), game, repo: `${game.githubOwner}/${game.githubRepo}` }]
        : [],
    );
}

/** Looks at each open first build once a minute and queues the ones that are ready to land. */
export function createFirstBuilds(ctx: PromotionContext) {
  const looked = new Map<string, number>();
  return async (): Promise<void> => {
    for (const { jobId, ticket, game, repo } of openFirstBuilds(ctx)) {
      if (ctx.now() - (looked.get(jobId) ?? -Infinity) < LOOK_MS) continue;
      looked.set(jobId, ctx.now());
      const before = readPromotion(ctx.deps.db, game.id, ticket);
      // A merge that failed is tried again once its worker has pushed something new.
      if (before && !(before.step === 'failed' && before.failedStep === 'merging')) continue;
      try {
        const pull = await findPull(ctx, repo, game.githubOwner!, ticket);
        if (!pull || before?.sha === pull.head.sha) continue;
        if (!pull.merged_at && (await landing(ctx, game, repo, ticket, pull, true)) !== 'ready') continue;
        const at = new Date(ctx.now()).toISOString();
        if (before) dropPromotion(ctx.deps.db, before);
        addPromotion(ctx.deps.db, {
          ...{ kind: 'first-build', jobId, roundId: '', gameId: game.id, ticket, sha: pull.head.sha, pr: pull.number },
          ...{ step: 'merging', createdAt: at, stepAt: at },
        });
      } catch (error) {
        ctx.deps.log({ event: 'first_build_look_error', gameId: game.id, ticket, error: (error as Error).message });
      }
    }
  };
}

async function merge(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  let pull = await readPull(ctx, repo, row.pr!);
  if (!pull.merged_at) {
    const safe = pull.head.sha === row.sha && (await landing(ctx, game, repo, row.ticket, pull, true)) === 'ready';
    if (!safe) {
      // The head moved, a check turned red or somebody put a hold on it: start over from the next look.
      dropPromotion(ctx.deps.db, row);
      return null;
    }
    pull = await mergeHead(ctx, repo, pull);
  }
  if (!pull.merged_at || !pull.merge_commit_sha) return null;
  recordStage(ctx, game, row.ticket, 'merged', pull.merged_at, pull.merge_commit_sha);
  return { step: 'publishing', mergeSha: pull.merge_commit_sha, mergedAt: pull.merged_at } satisfies Partial<Promotion>;
}

/** The draft its maker opens, once that was built after the merge; the job ends by the same rule. */
function servedDraft(ctx: PromotionContext, row: Promotion, game: GameRow): string | undefined {
  return servedAfterMerge(ctx.deps.db, game.id, [], [row.mergedAt!])
    ? (gameMediaBuilds(ctx.deps, [game.id])[0]?.buildId ?? undefined)
    : undefined;
}

async function publish(ctx: PromotionContext, row: Promotion, game: GameRow): Promise<Partial<Promotion> | null> {
  const waiting = row.retryAt !== undefined && ctx.now() < Date.parse(row.retryAt);
  let code: number | undefined;
  if (!servedDraft(ctx, row, game)) {
    if (waiting) return null;
    const run = ctx.gm(['publish', game.slug!, '--sha', row.mergeSha!, '--json'], 180 * 60_000);
    void run.then((result) => (code = result.code));
    // gm plays the published build for up to two hours before it ends; its maker needn't wait for that.
    while (code === undefined && !servedDraft(ctx, row, game)) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([run, new Promise((resolve) => (timer = setTimeout(resolve, BUILD_LOOK_MS)))]);
      clearTimeout(timer);
    }
  }
  const buildId = servedDraft(ctx, row, game);
  if (buildId) {
    recordServedBuild(ctx.deps, row.jobId!, buildId);
    return { step: 'drafted' };
  }
  if (code === LOOK_AGAIN) return null;
  // A busy host makes good tests time out, so one failure is tried once more.
  if (row.retryAt) throw new StepFailure('publish_failed');
  return { retryAt: new Date(ctx.now() + RETRY_MS).toISOString() };
}

export function advanceFirstBuild(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  if (row.step === 'merging') return merge(ctx, row, game, repo);
  if (row.step === 'publishing') return publish(ctx, row, game);
  return null;
}

/** Activity reads the ticket's label: a build that could not land says Stopped, not "Waiting for checks". */
export async function stopFirstBuild(ctx: PromotionContext, row: Promotion, repo: string): Promise<void> {
  const issue = `${reviewRepoPath(repo)}/issues/${row.ticket}`;
  const { labels } = (await ctx.github('GET', issue)) as { labels: { name: string }[] };
  const lanes = labels.map(({ name }) => name).filter((name) => /:(?:ci-wait|human-review|merging)$/iu.test(name));
  const prefix = lanes[0]?.split(':')[0] ?? 'agent';
  await ctx.github('POST', `${issue}/labels`, { labels: [`${prefix}:error`] });
  for (const name of lanes) await ctx.github('DELETE', `${issue}/labels/${encodeURIComponent(name)}`);
}
