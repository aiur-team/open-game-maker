import { schema } from '@ogm/db';
import { and, asc, eq, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { requireInputCheck } from '../input-checks/gate.js';
import { inputCheckStatus } from '../input-checks/run.js';
import { settleWaitingRelease } from '../input-checks/waiting.js';
import { endHold, heldBack, holdBuild, holdOf, holdPublish, waitingPublishes } from '../releases/build-hold.js';
import { ReleaseError } from '../releases/errors.js';
import { requireGameBranch } from '../releases/preview.js';
import { updatePublishResult } from '../releases/refused-release.js';
import { releaseCheckEnabled } from '../releases/release-check-store.js';
import { releaseRuntimeFor } from '../releases/routes.js';

const WhoBody = z.object({ by: z.string().trim().min(1).max(120) }).strict();

const { branches, builds, games, publishChecks } = schema;

function buildFor(c: Context<ApiBindings>) {
  const build = c
    .get('deps')
    .db.select()
    .from(builds)
    .where(eq(builds.id, c.req.param('buildId') ?? ''))
    .get();
  if (!build) throw new HttpError(404, 'build_not_found');
  return build;
}

/**
 * Every build of any game that waits for its input check or its release, and every newest one that is held, the oldest
 * first.
 */
function pendingBuilds(deps: AppDeps) {
  const held = sql`EXISTS (SELECT 1 FROM app_meta m WHERE m.key = 'release-hold:' || ${publishChecks.id})`;
  return deps.db
    .selectDistinct({
      game: games.slug,
      gameId: games.id,
      buildId: builds.id,
      gitSha: builds.gitSha,
      createdAt: builds.createdAt,
    })
    .from(publishChecks)
    .innerJoin(builds, eq(builds.id, publishChecks.buildId))
    .innerJoin(games, eq(games.id, builds.gameId))
    .innerJoin(branches, eq(branches.id, builds.branchId))
    .where(or(eq(publishChecks.publishResult, 'pending'), and(held, eq(branches.latestBuildId, builds.id))))
    .orderBy(asc(builds.createdAt), asc(builds.id))
    .all()
    .map((build) => {
      const status = inputCheckStatus(deps, build.buildId);
      const reason = 'reason' in status ? { reason: status.reason } : {};
      return { ...build, inputCheck: status.state, ...reason, held: heldBack(deps, build.buildId) ?? null };
    });
}

async function releaseHeld(deps: AppDeps, build: typeof builds.$inferSelect, by: string) {
  if (!heldBack(deps, build.id)) throw new ReleaseError('build_not_held', 409);
  if (requireGameBranch(deps, build.gameId, build.branchId).latestBuildId !== build.id) {
    updatePublishResult(deps, build.id, 'skipped');
    throw new ReleaseError('build_superseded', 409);
  }
  requireInputCheck(deps, build);
  /* Where the release check is on, it makes the version itself. */
  const byCheck = releaseCheckEnabled(deps);
  if (!byCheck) await settleWaitingRelease(deps, releaseRuntimeFor(deps), build.gameId, build.id, true);
  /* A version that could not be made leaves the build held. A private game needs none: its players get the build now. */
  const held = !byCheck && waitingPublishes(deps, build.id).length > 0 && holdOf(deps, build.id) !== undefined;
  if (!held) endHold(deps, build, by);
  const status = inputCheckStatus(deps, build.id);
  const rows = deps.db.select().from(publishChecks).where(eq(publishChecks.buildId, build.id)).all();
  return {
    buildId: build.id,
    held,
    publishResult: rows.at(-1)?.publishResult ?? null,
    errors: 'errors' in status ? status.errors : [],
  };
}

async function answered<T extends object>(c: Context<ApiBindings>, action: () => Promise<T>) {
  try {
    return c.json(await action());
  } catch (error) {
    if (error instanceof ReleaseError) throw new HttpError(error.status as 409, error.code);
    throw error;
  }
}

/** `gm publish --hold`: the version of this upload waits for somebody who has looked at it. */
export function holdUpload(deps: AppDeps, gameId: string, checkId: string, holder: string | undefined): void {
  if (!holder) return;
  const { by } = holdPublish(deps, checkId, holder.slice(0, 120));
  deps.log({ event: 'build_held', gameId, checkId, by });
}

/** Which builds wait, and holding one back from the players (#4868). */
export const buildHoldRoutes = new Hono<ApiBindings>()
  .get('/builds/pending', (c) => {
    requireOperator(c);
    c.header('cache-control', 'no-store');
    return c.json({ builds: pendingBuilds(c.get('deps')) });
  })
  .post('/builds/:buildId/hold', async (c) => {
    requireOperator(c);
    const { by } = await parseBody(c, WhoBody);
    const build = buildFor(c);
    return answered(c, async () => ({ buildId: build.id, held: await holdBuild(c.get('deps'), build, by) }));
  })
  .post('/builds/:buildId/release', async (c) => {
    requireOperator(c);
    const { by } = await parseBody(c, WhoBody);
    const build = buildFor(c);
    return answered(c, () => releaseHeld(c.get('deps'), build, by));
  });
