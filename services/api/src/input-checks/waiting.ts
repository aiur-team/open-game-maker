import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { holdOf } from '../releases/build-hold.js';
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

const settling = new WeakMap<AppDeps, Map<string, Promise<boolean>>>();

/**
 * Makes the release that waited for this build's input check, or ends it when the build did not pass. True: made. Who
 * asks for a build that is being settled gets that answer: a second try would end the release that the first one makes.
 */
export function settleWaitingRelease(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  buildId: string,
  evenHeld = false,
): Promise<boolean> {
  const running = settling.get(deps) ?? new Map<string, Promise<boolean>>();
  settling.set(deps, running);
  const settled =
    running.get(buildId) ?? settle(deps, runtime, gameId, buildId, evenHeld).finally(() => running.delete(buildId));
  running.set(buildId, settled);
  return settled;
}

async function settle(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  buildId: string,
  evenHeld: boolean,
): Promise<boolean> {
  if (!cleared(deps, buildId) && !playersHad(deps, gameId, buildId)) {
    updatePublishResult(deps, buildId, 'failed');
    return false;
  }
  // The release check makes the release itself, once it has passed as well. A held build waits for a person (#4868).
  if (releaseCheckEnabled(deps)) return false;
  const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
  if (!build) return false;
  if (holdOf(deps, buildId) && !evenHeld) {
    if (requireGameBranch(deps, gameId, build.branchId).latestBuildId !== buildId)
      updatePublishResult(deps, buildId, 'skipped');
    return false;
  }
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
      evenHeld,
    });
    updatePublishResult(deps, buildId, 'published');
    return true;
  } catch (error) {
    const code = error instanceof ReleaseError ? error.code : (error as Error).name;
    /* Held while the release was being prepared. */
    if (code === 'build_held') return false;
    deps.log({ event: 'waiting_release_not_made', gameId, buildId, code });
    noteRefused(deps, buildId, gateErrors(error));
    /* Whoever releases a held build is there to try again when something only failed for now. */
    if (evenHeld && !(error instanceof ReleaseError)) return false;
    updatePublishResult(deps, buildId, OVERTAKEN.has(code) ? 'skipped' : 'failed');
    return false;
  }
}
