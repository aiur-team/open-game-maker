import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { requireInputCheck } from '../input-checks/gate.js';
import { liveBuildId, runningEdit } from '../review-rounds/promotion-store.js';
import { holdEndedAt } from './build-hold.js';
import { ReleaseError } from './errors.js';
import { requireOffersBuilt } from './merged-offers.js';
import type { PublishInput } from './publish-input.js';
import { releaseCheckActor, requireReleaseCheck } from './release-check-store.js';

/** Every new version passes here, whoever made it and however. */
export function requireChecks(
  deps: AppDeps,
  {
    gameId,
    buildId,
    mode,
    designRev,
  }: { gameId: string; buildId: string; mode?: 'automatic' | 'backfill'; designRev?: number },
): void {
  requireReleaseCheck(deps, buildId, mode === 'backfill' ? undefined : designRev);
  requireInputCheck(deps, { id: buildId, gameId });
}

/** The files of merged offers have to be in the build before it is played with every input. */
export async function requirePlayable(
  deps: AppDeps,
  build: { id: string; gameId: string; gitSha: string },
  mode?: 'automatic' | 'backfill',
): Promise<void> {
  if (mode !== 'backfill') await requireOffersBuilt(deps, build);
  requireInputCheck(deps, build);
}

export function requireReleaseJob(deps: AppDeps, gameId: string, jobId: string, allowDone: boolean): void {
  const job = deps.sqlite
    .prepare<[string, string], { state: string }>('SELECT state FROM jobs WHERE id = ? AND game_id = ?')
    .get(jobId, gameId);
  if (!job || job.state === 'failed' || job.state === 'cancelled' || (!allowDone && job.state === 'done'))
    throw new ReleaseError('job_not_active', 409);
}

const overKey = (jobId: string) => `release-over:${jobId}`;

/** The build of this publish is an approved edit's: it may replace only the live build the edit was compared with. */
export function noteOverBuild(db: Db, gameId: string, gitSha: string, jobId: string): void {
  const value = runningEdit(db, gameId, gitSha)?.overBuild;
  if (value !== undefined)
    db.insert(schema.appMeta)
      .values({ key: overKey(jobId), value })
      .onConflictDoNothing()
      .run();
}

/**
 * Another build went live while an approved edit's was made, so nobody knows that the edit is the newer one (#5361). A
 * save in between is a new version of the same build, and a person who releases this one decides that themselves.
 */
export function isOvertaken(
  deps: AppDeps,
  build: { id: string; gameId: string; jobId: string | null },
  { actor, evenHeld }: Pick<PublishInput, 'actor' | 'evenHeld'>,
): boolean {
  if (actor !== releaseCheckActor || evenHeld || !build.jobId || holdEndedAt(deps, build.id)) return false;
  const { appMeta } = schema;
  const over = deps.db
    .select()
    .from(appMeta)
    .where(eq(appMeta.key, overKey(build.jobId)))
    .get();
  // Live itself by now: a later version of it replaces nothing else.
  return over !== undefined && ![over.value, build.id].includes(liveBuildId(deps.db, build.gameId));
}
