import type { AppDeps } from '../app/types.js';

/**
 * Asks the health check to open a public game after main got a new version that was not released, mostly because its
 * release was refused. Players keep the live release, but this once closed the game's link to all of them (#3731), and
 * nobody else would notice. A private or Coming soon game is left out: ordinary players can't open it.
 */
export function checkAfterRefusal(deps: AppDeps, buildId: string): void {
  deps.sqlite
    .prepare(
      `INSERT INTO game_health_events (game_id, game_slug, created_at)
       SELECT g.id, g.slug, ? FROM builds b JOIN games g ON g.id = b.game_id
       JOIN branches br ON br.id = b.branch_id AND br.name = 'main'
       WHERE b.id = ? AND g.visibility = 'listed' AND g.release_state = 'released' AND g.test = 0
         AND g.delisted_at IS NULL AND g.published_release_id IS NOT NULL`,
    )
    .run(new Date().toISOString(), buildId);
}
