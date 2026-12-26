import type { AppDeps } from '../app/types.js';
import { buildSupersededAt } from '../artifacts/published.js';

/**
 * A release must not break the rooms open on the version before (#4206): a build players were served stays playable,
 * after a newer one replaced it, for the host and the seated players of a room still open on it, until that room ends.
 * A seat comes from opening the room's invite, so an invite works too. Nobody else gets the build, and a delist, an
 * unpublish, a rollback away from it or a failed release check still revokes it at once, as for the grace window.
 * Only a playing room counts: creating one checks its build, and an editing room takes any build ID it is given.
 */
export function roomHoldsBuild(deps: AppDeps, gameId: string, buildId: string, userId: string): boolean {
  const seated = deps.sqlite
    .prepare<[string, string, string, string], { id: string }>(
      `
    SELECT r.id FROM rooms r
    WHERE r.game_id = ? AND r.build_id = ? AND r.ended_at IS NULL AND r.initial_phase = 'playing'
      AND (r.owner_id = ? OR EXISTS (SELECT 1 FROM room_members m
        WHERE m.room_id = r.id AND m.user_id = ? AND m.revoked_at IS NULL))
    LIMIT 1
  `,
    )
    .get(gameId, buildId, userId, userId);
  return seated !== undefined && buildSupersededAt(deps, gameId, buildId) !== undefined;
}
