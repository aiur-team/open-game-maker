import { schema } from '@ogm/db';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { recordServedBuild } from '../builds/newer-build.js';
import type { GameRow } from '../games/games.js';
import { gameMediaBuilds } from '../games/media.js';
import { servedAfterMerge } from '../jobs/served-proof.js';
import { reviewRepoPath } from './github.js';
import { HANDED_IN, landing, mergeHead, readPull, ticketRepo } from './landing.js';
import { contains, findPull, recordStage, StepFailure, type PromotionContext } from './promotion-github.js';
import { addPromotion, dropPromotion, readPromotion, writePromotion, type Promotion } from './promotion-store.js';

// A new game's finished first build becomes the game its maker opens (#5211): merge its exact green head, then publish
// it to the game's own draft. Nothing goes to players, so nobody approves it.

export const LOOK_MS = 60_000;
const RETRY_MS = 20 * 60_000;
/** The host's publish command answers this when another publish of the game ran meanwhile: look again. */
export const LOOK_AGAIN = 75;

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
      if (before && before.step !== 'failed') continue;
      try {
        if (before?.failedStep === 'publishing') {
          // Somebody repaired it: the game is there after all.
          const at = new Date(ctx.now()).toISOString();
          if (await finish(ctx, before, game, repo))
            writePromotion(ctx.deps.db, { ...before, step: 'drafted', stepAt: at });
          continue;
        }
        // A merge that failed is tried again once its worker has pushed something new.
        const pull = await findPull(ctx, repo, game.githubOwner!, ticket);
        if (!pull || before?.sha === pull.head.sha) continue;
        if (before) await resumeFirstBuild(ctx, before, game);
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
    const state = pull.head.sha === row.sha ? await landing(ctx, game, repo, row.ticket, pull, true) : 'waiting';
    if (state === 'unknown') return null;
    if (state !== 'ready' || game.visibility !== 'private') {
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

/** True once the draft its maker opens holds the merge; the job keeps that build, which sends "playable". */
async function finish(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string): Promise<boolean> {
  if (!servedAfterMerge(ctx.deps.db, game.id, [], [row.mergedAt!])) return false;
  const buildId = gameMediaBuilds(ctx.deps, [game.id])[0]?.buildId;
  const build = buildId && ctx.deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
  // A publish of an older main can end after the merge.
  if (!build || (build.gitSha !== row.mergeSha && !(await contains(ctx, repo, row.mergeSha!, build.gitSha))))
    return false;
  recordServedBuild(ctx.deps, row.jobId!, build.id);
  return true;
}

async function publish(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  // gm plays the published build for up to two hours before it ends; its maker needn't wait for that.
  if (await finish(ctx, row, game, repo)) return { step: 'drafted' } satisfies Partial<Promotion>;
  const run = ctx.runs.get(game.id);
  if (!run) {
    // Of a game listed meanwhile, a published build would go to players.
    if (game.visibility !== 'private') throw new StepFailure('game_is_listed');
    if (row.retryAt && ctx.now() < Date.parse(row.retryAt)) return null;
    // It runs beside the passes, so a long build holds up no other game.
    const started: { code?: number } = {};
    ctx.runs.set(game.id, started);
    void ctx.gm(['publish', game.slug!, '--sha', row.mergeSha!, '--json'], 180 * 60_000).then(
      ({ code }) => (started.code = code),
      () => (started.code = 1),
    );
    return null;
  }
  if (run.code === undefined) return null;
  ctx.runs.delete(game.id);
  if (run.code === LOOK_AGAIN) return null;
  // A busy host makes good tests time out, so one failure is tried once more.
  if (row.retryAt) throw new StepFailure('publish_failed');
  return { retryAt: new Date(ctx.now() + RETRY_MS).toISOString() } satisfies Partial<Promotion>;
}

export function advanceFirstBuild(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  if (row.step === 'merging') return merge(ctx, row, game, repo);
  if (row.step === 'publishing') return publish(ctx, row, game, repo);
  return null;
}

/** Activity reads the ticket's label: a build that could not land says Stopped, not "Waiting for checks". */
export async function stopFirstBuild(ctx: PromotionContext, row: Promotion, game: GameRow): Promise<void> {
  const { issue, names } = await ticketLabels(ctx, row, game);
  const lanes = names.filter((name) => HANDED_IN.test(name));
  const prefix = lanes[0]?.split(':')[0] ?? 'agent';
  await ctx.github('POST', `${issue}/labels`, { labels: [`${prefix}:error`] });
  for (const name of lanes) await ctx.github('DELETE', `${issue}/labels/${encodeURIComponent(name)}`);
}

/** Takes that label off again once its worker has handed in something new. */
async function resumeFirstBuild(ctx: PromotionContext, row: Promotion, game: GameRow): Promise<void> {
  const { issue, names } = await ticketLabels(ctx, row, game);
  if (!names.some((name) => HANDED_IN.test(name))) return;
  for (const name of names.filter((label) => /:error$/iu.test(label)))
    await ctx.github('DELETE', `${issue}/labels/${encodeURIComponent(name)}`);
}

async function ticketLabels(ctx: PromotionContext, row: Promotion, game: GameRow) {
  const issue = `${reviewRepoPath(ticketRepo(ctx, game))}/issues/${row.ticket}`;
  const { labels } = (await ctx.github('GET', issue)) as { labels: { name: string }[] };
  return { issue, names: labels.map(({ name }) => name) };
}
