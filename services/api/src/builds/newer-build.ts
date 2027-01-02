import { readGit } from '@ogm/config/checkout-git';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { PUBLISH_ACTOR } from '../app/internal-auth.js';
import { ensureCommit } from '../operator/ensure-commit.js';
import { reviewDaemonForGame } from '../review-rounds/daemon.js';
import { reviewCheckout } from '../review-rounds/tracks.js';

const SHA = /^[0-9a-f]{40}$/u;

// Whether the branch's newest build already holds this job's commit: the build of an older commit then arrived late
// and must not replace it (#3948). `gm publish` builds an older commit on purpose, so its jobs are never late. When
// git can't say, the build publishes as usual.
export async function arrivedLate(
  deps: AppDeps,
  job: typeof schema.jobs.$inferSelect,
  newestBuildId: string,
  gitSha: string,
): Promise<boolean> {
  if (job.creatorId === PUBLISH_ACTOR || job.aiurIssueNumber === null) return false;
  const newest = deps.db.select().from(schema.builds).where(eq(schema.builds.id, newestBuildId)).get()?.gitSha;
  const daemon = reviewDaemonForGame(deps.db, job.gameId);
  if (!daemon || !newest || newest === gitSha || !SHA.test(newest) || !SHA.test(gitSha)) return false;
  try {
    const checkout = await reviewCheckout(daemon.checkoutPath, String(job.aiurIssueNumber), daemon.repo);
    await ensureCommit(checkout, newest);
    await readGit(checkout, ['merge-base', '--is-ancestor', gitSha, newest], { timeout: 15_000 });
    return true;
  } catch (error) {
    // Exit 1 is git's "not contained"; anything else is a checkout that can't answer.
    if ((error as { code?: unknown }).code !== 1)
      deps.log({ event: 'build_order_unknown', jobId: job.id, gameId: job.gameId });
    return false;
  }
}

export const lateBuildPrefix = 'game-late-build:';

/** Keeps which build holds a job's work when the build itself was made by another job, such as `gm publish`. */
export function recordServedBuild(deps: AppDeps, jobId: string, buildId: string): void {
  deps.sqlite
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(lateBuildPrefix + jobId, buildId);
}

// A late build is dropped and gets no `builds` row, so the job keeps the id of the newest build that holds its work.
export function recordLateBuild(deps: AppDeps, job: typeof schema.jobs.$inferSelect, newestBuildId: string): void {
  recordServedBuild(deps, job.id, newestBuildId);
  deps.log({ event: 'build_superseded', jobId: job.id, gameId: job.gameId, buildId: newestBuildId });
}
