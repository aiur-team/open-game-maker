import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import { PUBLISH_ACTOR } from '../app/internal-auth.js';
import type { AppDeps } from '../app/types.js';
import { PublishFailure } from './publish-failure.js';

type JobRow = typeof schema.jobs.$inferSelect;

/**
 * The build an earlier try of this `gm publish` stored before the API restarted (#3694). The upload route checked that
 * the retry carries the same content. A daemon's job may upload another commit later, so its builds are never continued.
 */
export function storedBuild(deps: AppDeps, job: JobRow) {
  if (job.creatorId !== PUBLISH_ACTOR) return undefined;
  return deps.db.select().from(schema.builds).where(eq(schema.builds.jobId, job.id)).get();
}

/** The build of a publish that stopped between its release and its answer: only the answer is left to give. */
export function releasedBuild(deps: AppDeps, job: JobRow): string | undefined {
  const stored = storedBuild(deps, job);
  if (!stored) return undefined;
  return deps.db
    .select({ buildId: schema.releases.buildId })
    .from(schema.releases)
    .where(eq(schema.releases.buildId, stored.id))
    .get()?.buildId;
}

/**
 * Makes a build that never went live ready to be uploaded again under its own id. The `.complete` marker goes first, so
 * no moment shows a build with files missing. A build stored after it stays live.
 */
export async function reopenBuild(
  deps: AppDeps,
  stored: typeof schema.builds.$inferSelect,
  liveBuildId: string | null,
): Promise<{ id: string }> {
  const setStatus = (status: 'building' | 'failed') =>
    deps.db.update(schema.builds).set({ status }).where(eq(schema.builds.id, stored.id)).run();
  const live =
    liveBuildId && deps.db.select().from(schema.builds).where(eq(schema.builds.id, liveBuildId)).get()?.createdAt;
  if (live && live > stored.createdAt) {
    if (stored.status === 'building') setStatus('failed');
    throw new PublishFailure('build_superseded');
  }
  const directory = buildDir(deps.config.gamesRoot, stored.gameId, stored.id);
  await rm(join(directory, '.complete'), { force: true });
  await rm(directory, { recursive: true, force: true });
  setStatus('building');
  return { id: stored.id };
}
