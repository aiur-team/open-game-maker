import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { and, eq, sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { verifiedManifest } from '../promotions/manifest.js';
import { playersVersion } from '../promotions/players.js';
import { releaseFailed } from '../releases/release-check-store.js';
import { listReleases } from '../releases/release-response.js';
import { gmBin } from '../releases/rights.js';
import { createReviewGitHubRequest } from './github.js';
import {
  StepFailure,
  awaitMerge,
  compare,
  fileRepair,
  recordStage,
  requestMerge,
  type GitHubRequest,
  type GmRun,
  type PromotionContext,
} from './promotion-github.js';
import { createChatEdits } from './chat-edits.js';
import { advanceFirstBuild, createFirstBuilds, LOOK_AGAIN, LOOK_MS, stopFirstBuild } from './first-build.js';
import { NOT_WAITING, playCheck, waitForPlayers, type PlayCheck } from './nobody-plays.js';
import { ticketRepo } from './landing.js';
import {
  approvedEdit,
  enqueueApproved,
  isWaiting,
  liveBuildId,
  openPromotions,
  readPromotion,
  STOPPED,
  stoppedChanges,
  TAKEN_BACK,
  writePromotion,
  type Promotion,
} from './promotion-store.js';

export type { GitHubRequest, GmRun } from './promotion-github.js';

// Runs each queued creator-edit promotion one step per pass (#3326): merge, `gm publish` with the CDN upload (#3307),
// `gm promote` (#3321). A failure before `gm promote` keeps the previous version live; the card says "not promoted"
// and one repair ticket per game is filed or updated.

// gm publish gives its review hook up to 150 min; never kill a slow but good publish.
const PUBLISH_TIMEOUT_MS = 180 * 60_000;
// gm promote retries each call 3 x 60 s; its prod call is idempotent, so a failed run is retried for a while.
const PROMOTE_TIMEOUT_MS = 10 * 60_000;
/** A build takes minutes, and a release check longer, so a publish that could not end is not repeated at once. */
const PUBLISH_AGAIN_MS = 5 * 60_000;
const PROMOTE_RETRY_MS = 20 * 60_000;
// Errors that are not a known step failure (GitHub refusing a call, say) retry; past this they fail the promotion.
const STUCK_MS = 60 * 60_000;

/** Runs gm, or the host's own program in its place, which gets gm's path and arguments. */
export const gmRunner =
  (command?: string): GmRun =>
  (args, timeoutMs) =>
    new Promise((resolve) => {
      execFile(
        command ?? process.execPath,
        [gmBin, ...args],
        { cwd: homedir(), timeout: timeoutMs, maxBuffer: 8_388_608 },
        (error, stdout) => resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout }),
      );
    });

function lastJson(stdout: string): Record<string, unknown> | null {
  const line = stdout
    .trim()
    .split('\n')
    .reverse()
    .find((text) => text.startsWith('{'));
  try {
    return line ? (JSON.parse(line) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const commitOf = ({ deps }: PromotionContext, buildId: string) =>
  deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get()?.gitSha;

/** A release already published from the merge commit (og-batch publishes after its merge, or a pass that crashed). */
function existingRelease(ctx: PromotionContext, game: GameRow, sha: string) {
  return listReleases(ctx.deps, game.id)
    .reverse()
    .find(
      (release) =>
        commitOf(ctx, release.buildId) === sha && verifiedManifest(ctx.deps.config.gamesRoot, game.id, release.buildId),
    );
}

const gameOf = ({ deps }: PromotionContext, { gameId }: Promotion) =>
  deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();

function liveVersion({ deps }: PromotionContext, { publishedReleaseId }: GameRow) {
  const { releases, builds } = schema;
  return deps.db
    .select({ release: releases, sha: builds.gitSha })
    .from(releases)
    .innerJoin(builds, eq(builds.id, releases.buildId))
    .where(eq(releases.id, publishedReleaseId ?? ''))
    .get();
}

/** The studio's live version of the game when this edit is in it, however that version was released. */
async function liveWith(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  const live = liveVersion(ctx, game);
  if (!live?.sha || releaseFailed(ctx.deps, live.release.id)) return undefined;
  const status = await compare(ctx, repo, row.mergeSha!, live.sha);
  if (status === 'ahead' || status === 'identical') return live.release;
  // Out since this edit was merged, from a commit that GitHub cannot place: nobody knows which of the two is newer. A
  // save on an older build is a later version of it, so its first one counts.
  const first = listReleases(ctx.deps, game.id).find(({ buildId }) => buildId === live.release.buildId)!;
  const isNewer = row.mergedAt && Date.parse(first.publishedAt) > Date.parse(row.mergedAt);
  if (row.step === 'publishing' && isNewer && status !== 'behind') throw new StepFailure('live_version_unclear');
  return undefined;
}

/** Players can get a change after its record stopped: the sending loop goes on, or somebody releases by hand (#4981). */
async function noteArrived(ctx: PromotionContext, looked: Set<string>): Promise<void> {
  const { db } = ctx.deps;
  for (const row of stoppedChanges(db)) {
    const game = gameOf(ctx, row);
    if (!game?.githubOwner || !game.publishedReleaseId) continue;
    if (!['live', 'here', undefined].includes(playersVersion(ctx.deps, game.id)?.state)) continue;
    const look = `${row.gameId}:${row.ticket}:${row.stepAt}:${game.publishedReleaseId}`;
    if (looked.has(look)) continue;
    const release = await liveWith(ctx, row, game, `${game.githubOwner}/${game.githubRepo}`);
    looked.add(look);
    if (!release || readPromotion(db, row.gameId, row.ticket)?.stepAt !== row.stepAt) continue;
    const stepAt = new Date(ctx.now()).toISOString();
    const there = { step: 'live' as const, version: release.version, failedStep: undefined, error: undefined };
    writePromotion(db, { ...row, ...there, stepAt });
  }
}

async function publish(
  ctx: PromotionContext,
  row: Promotion,
  game: GameRow,
  repo: string,
): Promise<Partial<Promotion> | null> {
  const done = existingRelease(ctx, game, row.mergeSha!);
  if (done) {
    recordStage(ctx, game, row.ticket, 'cdn_verified', new Date(ctx.now()).toISOString(), done.version);
    return { step: 'promoting', version: done.version };
  }
  const waits = await waitForPlayers(ctx, row, game);
  // An API that stopped during a publish left what that one was compared with.
  if (waits) return { ...waits, overBuild: undefined };
  if (row.retryAt && ctx.now() < Date.parse(row.retryAt)) return null;
  // A newer version went out while this edit waited, or before somebody pressed Try again. Publishing it now would take
  // players back behind that one. Read again after the wait: asking who plays takes up to a minute.
  const compared = gameOf(ctx, row)!;
  const newer = await liveWith(ctx, row, compared, repo);
  if (newer) return { step: 'promoting', version: newer.version };
  const overBuild = liveVersion(ctx, compared)?.release.buildId ?? '';
  writePromotion(ctx.deps.db, { ...row, waitsFor: undefined, retryAt: undefined, overBuild });
  const result = await ctx.gm(['publish', game.slug!, '--sha', row.mergeSha!, '--json'], PUBLISH_TIMEOUT_MS);
  // Another publish of the game ran, or the build waits for its release check, which makes the release by itself.
  if (result.code === LOOK_AGAIN) return { retryAt: new Date(ctx.now() + PUBLISH_AGAIN_MS).toISOString() };
  // Refused, since another build went live meanwhile: compare with that one.
  const released = listReleases(ctx.deps, game.id).some(({ buildId }) => commitOf(ctx, buildId) === row.mergeSha);
  if (!released && liveBuildId(ctx.deps.db, game.id) !== overBuild) return { retryAt: undefined, overBuild: undefined };
  const out = lastJson(result.stdout);
  // A private game's build gets no release: its maker opens it, and nobody else plays it.
  const isPrivate = out?.publishResult === 'skipped' && game.visibility === 'private';
  if (result.code === 0 && out?.state === 'done' && isPrivate) return { step: 'drafted' };
  // A skipped or pending release is not a published one.
  if (result.code !== 0 || out?.state !== 'done' || out.publishResult || typeof out.buildId !== 'string')
    throw new StepFailure('publish_failed');
  const release = listReleases(ctx.deps, game.id).find((item) => item.buildId === out.buildId);
  if (!release || !verifiedManifest(ctx.deps.config.gamesRoot, game.id, release.buildId))
    throw new StepFailure('cdn_not_verified');
  recordStage(ctx, game, row.ticket, 'cdn_verified', new Date(ctx.now()).toISOString(), release.version);
  return { step: 'promoting', version: release.version };
}

/** While players.ts holds the game's live version, this edit's or a newer one's: what keeps it waiting. */
function heldForPlayers(ctx: PromotionContext, game: GameRow): Partial<Promotion> | undefined {
  if (playersVersion(ctx.deps, game.id)?.state !== 'saving') return undefined;
  const held = approvedEdit(ctx.deps.db, game.id, liveVersion(ctx, game)?.release.buildId ?? '');
  if (!held?.waitsFor) return undefined;
  const { waitsFor, waitsSince, saidWaiting } = held;
  return { waitsFor, waitsSince, ...(saidWaiting && { saidWaiting }) };
}

/** Production got the studio's live version, which is another one when the game went back from the edit meanwhile. */
async function arrived(ctx: PromotionContext, row: Promotion, repo: string): Promise<Partial<Promotion>> {
  const game = gameOf(ctx, row)!;
  if (!row.mergeSha || !liveVersion(ctx, game)?.sha) return { step: 'live' };
  const release = await liveWith(ctx, row, game, repo);
  if (!release) throw new StepFailure(TAKEN_BACK);
  return { step: 'live', version: release.version };
}

async function promote(
  ctx: PromotionContext,
  row: Promotion,
  game: GameRow,
  repo: string,
): Promise<Partial<Promotion> | null> {
  const held = heldForPlayers(ctx, game);
  if (held) return held;
  // Without `--version`: a newer version may be live by now, and naming this one would take players back (#4519).
  // `--ticket` makes gm promote record the clock's `promoted` stage on the studio.
  const args = ['promote', game.slug!, '--ticket', row.ticket, '--json'];
  if ((await ctx.gm(args, PROMOTE_TIMEOUT_MS)).code === 0) return arrived(ctx, row, repo);
  const heldNow = heldForPlayers(ctx, game);
  if (heldNow) return heldNow;
  if (ctx.now() - Date.parse(row.stepAt) > PROMOTE_RETRY_MS) throw new StepFailure('promote_failed');
  return null;
}

function advance(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  if (row.kind) return advanceFirstBuild(ctx, row, game, repo);
  if (row.step === 'queued') return requestMerge(ctx, row, game, repo);
  if (row.step === 'merging') return awaitMerge(ctx, row, game, repo);
  if (row.step === 'publishing') return publish(ctx, row, game, repo);
  if (row.step === 'promoting') return promote(ctx, row, game, repo);
  return null;
}

function wasStopped(db: Db, repo: string, { ticket }: Promotion): boolean {
  const { jobTickets } = schema;
  const ofTicket = and(
    sql`lower(${jobTickets.repo}) = ${repo.toLowerCase()}`,
    eq(jobTickets.issueNumber, Number(ticket)),
  );
  return db
    .select()
    .from(jobTickets)
    .where(ofTicket)
    .all()
    .some((row) => row.terminalState === 'cancelled' || (row.cancelRequestedAt && !row.terminalState));
}

async function repair(ctx: PromotionContext, row: Promotion, game: GameRow): Promise<void> {
  if (row.kind) await stopFirstBuild(ctx, row, game);
  const repairTicket = await fileRepair(ctx, row, game);
  // Its maker may have pressed Try again meanwhile.
  if (readPromotion(ctx.deps.db, row.gameId, row.ticket)?.stepAt === row.stepAt)
    writePromotion(ctx.deps.db, { ...row, repairTicket });
}

async function step(ctx: PromotionContext, row: Promotion): Promise<void> {
  const { db } = ctx.deps;
  const game = gameOf(ctx, row);
  if (!game?.slug || !game.githubOwner || !game.githubRepo) return;
  const repo = `${game.githubOwner}/${game.githubRepo}`;
  const at = () => new Date(ctx.now()).toISOString();
  if (row.step === 'failed') {
    await repair(ctx, row, game);
    return;
  }
  try {
    const next = await advance(ctx, row, game, repo);
    if (next) writePromotion(db, { ...row, ...NOT_WAITING, ...next, stepAt: at() });
  } catch (error) {
    if (!(error instanceof StepFailure) && ctx.now() - Date.parse(row.stepAt) <= STUCK_MS) throw error;
    let reason = error instanceof StepFailure ? error.message : `stuck: ${(error as Error).message.slice(0, 120)}`;
    if (['pr_closed', 'no_pr'].includes(reason) && wasStopped(db, ticketRepo(ctx, game), row)) reason = STOPPED;
    // Record the failure first: a repair ticket the tracker refuses now is filed on a later pass.
    const failed: Promotion = { ...row, step: 'failed', failedStep: row.step, error: reason, stepAt: at() };
    writePromotion(db, failed);
    /* Nobody is to repair what its creator stopped (#3682), or a version somebody went back from. */
    if (reason === STOPPED || reason === TAKEN_BACK) return;
    await repair(ctx, failed, game);
  }
}

export const promotionsWithToken = (
  deps: AppDeps,
  token: string,
  { gm, plays, firstBuilds }: { gm?: string; plays?: string; firstBuilds?: boolean },
) =>
  createPromotions(deps, {
    github: createReviewGitHubRequest(token, globalThis.fetch),
    gm: gmRunner(gm),
    plays: playCheck(plays),
    firstBuilds,
  });

export function createPromotions(
  deps: AppDeps,
  // `firstBuilds`: also merge and publish finished first builds (OGM_LAND_FIRST_BUILDS).
  // Without `plays` nobody can say who plays a listed game, so its edits wait.
  io: { github: GitHubRequest; gm?: GmRun; plays?: PlayCheck; now?: () => number; firstBuilds?: boolean },
) {
  const ctx: PromotionContext = {
    deps,
    github: io.github,
    gm: io.gm ?? gmRunner(),
    plays: io.plays ?? playCheck(),
    now: io.now ?? Date.now,
    runs: new Map(),
  };
  const looked = new Map<string, number>();
  const queueFirstBuilds = createFirstBuilds(ctx);
  const queueChatEdits = createChatEdits(ctx);
  const lookedArrived = new Set<string>();
  let running = false;
  return async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      enqueueApproved(deps.db, ctx.now());
      await queueChatEdits();
      await noteArrived(ctx, lookedArrived).catch((error: unknown) =>
        deps.log({ event: 'promotion_look_error', error: (error as Error).message }),
      );
      if (io.firstBuilds) await queueFirstBuilds();
      const rows = openPromotions(deps.db).sort((a, b) => (a.mergedAt ?? '').localeCompare(b.mergedAt ?? ''));
      for (const listed of rows) {
        // Another game's publish takes its time, and this one may have moved on.
        const row = readPromotion(deps.db, listed.gameId, listed.ticket);
        if (!row) continue;
        // One edit of a game at a time, in the order they were merged, or an older version would replace a newer one.
        const isNext = (other: Promotion) => other.gameId === row.gameId && other.step === 'publishing' && !other.kind;
        const first = isNext(row) ? (rows.find(isNext) ?? listed) : listed;
        if (first !== listed) {
          // It waits for what the first one waits for, and time behind it is not time it was stuck.
          const { waitsFor, waitsSince } = readPromotion(deps.db, first.gameId, first.ticket) ?? first;
          const stepAt = new Date(ctx.now()).toISOString();
          writePromotion(deps.db, { ...row, ...NOT_WAITING, ...(waitsFor && { waitsFor, waitsSince }), stepAt });
          continue;
        }
        if (row.kind && !io.firstBuilds) {
          // Time spent switched off is not time it was stuck.
          writePromotion(deps.db, { ...row, stepAt: new Date(ctx.now()).toISOString() });
          continue;
        }
        // Each look at a merge that waits is several GitHub reads, and one at who plays runs a program: once a minute.
        const key = `${row.gameId}:${row.ticket}`;
        if (row.step === 'merging' || isWaiting(row)) {
          if (ctx.now() - (looked.get(key) ?? -Infinity) < LOOK_MS) continue;
          looked.set(key, ctx.now());
        } else looked.delete(key);
        await step(ctx, row).catch((error: unknown) => {
          // A transient GitHub error leaves the step to retry on the next pass.
          deps.log({
            event: 'promotion_step_error',
            gameId: row.gameId,
            ticket: row.ticket,
            error: (error as Error).message,
          });
        });
      }
    } finally {
      running = false;
    }
  };
}
