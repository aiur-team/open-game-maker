import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { SAVE_PREFIX, saveId } from './checked-save.js';

/**
 * Asks the health check to open a public game after a publish to main that released nothing, mostly because it was
 * refused. Players keep the live release, but a refusal once closed the game's link to all of them (#3731), and nobody
 * else would notice. A private, Coming soon or test game is left out: ordinary players can't open it. It never throws,
 * so that it can't change how the publish itself ends.
 */
export function checkAfterRefusal(deps: AppDeps, gameId: string, branchId: string | null): void {
  try {
    deps.sqlite
      .prepare(
        `INSERT INTO game_health_events (game_id, game_slug, created_at)
         SELECT g.id, g.slug, ? FROM games g
         JOIN branches br ON br.game_id = g.id AND br.name = 'main'
         WHERE g.id = ? AND coalesce(?, br.id) IN (br.id, br.name) AND g.visibility = 'listed' AND g.release_state = 'released'
           AND g.test = 0 AND g.delisted_at IS NULL AND g.published_release_id IS NOT NULL`,
      )
      .run(new Date().toISOString(), gameId, branchId);
  } catch (error) {
    deps.log({ event: 'refused_publish_check_not_queued', gameId, reason: error instanceof Error ? error.name : '' });
  }
}

/** Ends a publish that waits for its release check. A refusal asks for a health check, as one at publish time does. */
export function updatePublishResult(
  deps: AppDeps,
  buildId: string,
  result: 'published' | 'skipped' | 'skipped_private' | 'failed',
): boolean {
  const updated = deps.db
    .update(schema.publishChecks)
    .set({ publishResult: result })
    .where(and(eq(schema.publishChecks.buildId, buildId), eq(schema.publishChecks.publishResult, 'pending')))
    .run();
  if (updated.changes > 0 && result === 'failed') {
    const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
    if (build) checkAfterRefusal(deps, build.gameId, build.branchId);
  }
  return updated.changes > 0;
}

/** What was changed after a save was never meant for players, so a save that waits for its check ends there. */
export function endMovedSaves<Branch extends { headRev: number }>(
  deps: AppDeps,
  branch: Branch,
  buildId: string,
): Branch {
  deps.sqlite
    .prepare(
      `UPDATE publish_checks SET publish_result = 'skipped'
       WHERE build_id = ? AND publish_result = 'pending' AND id LIKE '${SAVE_PREFIX}%' AND id <> ?`,
    )
    .run(buildId, saveId(buildId, branch.headRev));
  return branch;
}
