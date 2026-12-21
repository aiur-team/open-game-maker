import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { verifiedManifest } from '../promotion-releases/routes.js';
import { listReleases } from '../releases/release-response.js';
import { gmBin } from '../releases/rights.js';
import { createReviewGitHubRequest } from './github.js';
import {
  StepFailure,
  awaitMerge,
  fileRepair,
  recordStage,
  requestMerge,
  type GitHubRequest,
  type GmRun,
  type PromotionContext,
} from './promotion-github.js';
import { openPromotions, writePromotion, type Promotion } from './promotion-store.js';

export type { GitHubRequest, GmRun } from './promotion-github.js';

// Runs each queued creator-edit promotion one step per pass (#3326): merge, `gm publish` with the CDN upload (#3307),
// `gm promote` (#3321). Every failure is before `gm promote` flipped prod, or is prod refusing, so the previous version
// stays live; the card says "not promoted" and one repair ticket per game is filed or updated.

const PUBLISH_TIMEOUT_MS = 30 * 60_000;
const PROMOTE_TIMEOUT_MS = 5 * 60_000;

export const runGm: GmRun = (args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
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

async function publish(ctx: PromotionContext, row: Promotion, game: GameRow): Promise<Partial<Promotion>> {
  const result = await ctx.gm(['publish', game.slug!, '--sha', row.mergeSha!, '--json'], PUBLISH_TIMEOUT_MS);
  const out = lastJson(result.stdout);
  // A skipped or pending release is not a published one.
  if (result.code !== 0 || out?.state !== 'done' || out.publishResult || typeof out.buildId !== 'string')
    throw new StepFailure('publish_failed');
  const release = listReleases(ctx.deps, game.id).find((item) => item.buildId === out.buildId);
  if (!release || !verifiedManifest(ctx.deps.config.gamesRoot, game.id, release.buildId))
    throw new StepFailure('cdn_not_verified');
  recordStage(ctx, game, row.ticket, 'cdn_verified', new Date(ctx.now()).toISOString(), release.version);
  return { step: 'promoting', version: release.version };
}

async function promote(ctx: PromotionContext, row: Promotion, game: GameRow): Promise<Partial<Promotion>> {
  // `--ticket` makes gm promote record the clock's `promoted` stage on the studio.
  const args = ['promote', game.slug!, '--version', row.version!, '--ticket', row.ticket, '--json'];
  if ((await ctx.gm(args, PROMOTE_TIMEOUT_MS)).code !== 0) throw new StepFailure('promote_failed');
  return { step: 'live' };
}

function advance(ctx: PromotionContext, row: Promotion, game: GameRow, repo: string) {
  if (row.step === 'queued') return requestMerge(ctx, row, game, repo);
  if (row.step === 'merging') return awaitMerge(ctx, row, game, repo);
  if (row.step === 'publishing') return publish(ctx, row, game);
  if (row.step === 'promoting') return promote(ctx, row, game);
  return null;
}

async function step(ctx: PromotionContext, row: Promotion): Promise<void> {
  const { db } = ctx.deps;
  const game = db.select().from(schema.games).where(eq(schema.games.id, row.gameId)).get();
  if (!game?.slug || !game.githubOwner || !game.githubRepo) return;
  const repo = `${game.githubOwner}/${game.githubRepo}`;
  const at = () => new Date(ctx.now()).toISOString();
  if (row.step === 'failed') {
    writePromotion(db, { ...row, repairTicket: await fileRepair(ctx, row, game, repo) });
    return;
  }
  try {
    const next = await advance(ctx, row, game, repo);
    if (next) writePromotion(db, { ...row, ...next, stepAt: at() });
  } catch (error) {
    if (!(error instanceof StepFailure)) throw error;
    // Record the failure first: a repair ticket the tracker refuses now is filed on a later pass.
    const failed: Promotion = { ...row, step: 'failed', failedStep: row.step, error: error.message, stepAt: at() };
    writePromotion(db, failed);
    writePromotion(db, { ...failed, repairTicket: await fileRepair(ctx, failed, game, repo) });
  }
}

export const promotionsWithToken = (deps: AppDeps, token: string) =>
  createPromotions(deps, { github: createReviewGitHubRequest(token, globalThis.fetch) });

export function createPromotions(deps: AppDeps, io: { github: GitHubRequest; gm?: GmRun; now?: () => number }) {
  const ctx: PromotionContext = { deps, github: io.github, gm: io.gm ?? runGm, now: io.now ?? Date.now };
  let running = false;
  return async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (const row of openPromotions(deps.db)) {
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
