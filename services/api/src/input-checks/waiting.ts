import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { checkedBy, endMovedSaves } from '../releases/checked-save.js';
import { ReleaseError } from '../releases/errors.js';
import { gateErrors } from '../releases/gate-errors.js';
import { requireGameBranch } from '../releases/preview.js';
import { updatePublishResult } from '../releases/refused-release.js';
import { releaseCheckActor, releaseCheckEnabled } from '../releases/release-check-store.js';
import { publish, type ReleaseRuntime } from '../releases/service.js';
import { cleared, playersHad } from './gate.js';
import { noteRefused } from './run.js';

/** Somebody or something newer took its place while the build was being played. */
const OVERTAKEN = new Set([
  'design_superseded',
  'build_superseded',
  'pointer_moved',
  'game_unpublished',
  'job_not_active',
]);

/** Makes the release that waited for this build's input check, or ends it when the build did not pass. True: made. */
export async function settleWaitingRelease(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  buildId: string,
): Promise<boolean> {
  if (!cleared(deps, buildId) && !playersHad(deps, gameId, buildId)) {
    updatePublishResult(deps, buildId, 'failed');
    return false;
  }
  // The release check makes the release itself, once it has passed as well.
  if (releaseCheckEnabled(deps)) return false;
  const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
  if (!build) return false;
  const branch = endMovedSaves(deps, requireGameBranch(deps, gameId, build.branchId), buildId);
  const waiting = deps.db
    .select({ id: schema.publishChecks.id })
    .from(schema.publishChecks)
    .where(and(eq(schema.publishChecks.buildId, buildId), eq(schema.publishChecks.publishResult, 'pending')))
    .all();
  if (!waiting.length) return false;
  const words = checkedBy(deps, gameId, buildId, branch.headRev);
  const saved = words.actor !== releaseCheckActor;
  try {
    await publish(deps, runtime, {
      ...{ gameId, buildId, ...words },
      ...(saved ? { rev: branch.headRev } : { requireListed: true }),
    });
    updatePublishResult(deps, buildId, 'published');
    return true;
  } catch (error) {
    const code = error instanceof ReleaseError ? error.code : (error as Error).name;
    deps.log({ event: 'waiting_release_not_made', gameId, buildId, code });
    noteRefused(deps, buildId, gateErrors(error));
    updatePublishResult(deps, buildId, OVERTAKEN.has(code) ? 'skipped' : 'failed');
    return false;
  }
}
