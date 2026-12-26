import type { AppDeps } from '../app/types.js';
import { buildSupersededAt, playerBuild } from '../artifacts/published.js';

/** How long a room still holds a replaced build: its end may never be reported (a relay crash). `releases/gc.ts`
 * keeps the build for an open room at least as long, and through the room's first day. */
export const ROOM_BUILD_HOLD_MS = 24 * 60 * 60_000;

/**
 * A release must not break the rooms open on the version before (#4206): a build players were served stays playable,
 * after a newer one replaced it, for the host and the seated players of a room still open on it, until that room ends
 * or for `ROOM_BUILD_HOLD_MS` after the replacement. A seat comes from opening the room's invite, so an invite works
 * too. Nobody else gets the build, and a delist, an unpublish, a rollback away from it or a failed release check still
 * revokes it at once, as for the grace window. Only a playing room counts: creating one checks its build, and an
 * editing room takes any build ID it is given. A game that plays its release holds only replaced releases: a build that
 * was only on main, such as one whose release was refused, never reached its players.
 */
export function roomHoldsBuild(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  userId: string,
  now = Date.now(),
): boolean {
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
  if (seated === undefined) return false;
  const supersededAt = buildSupersededAt(deps, gameId, buildId, !playerBuild(deps, gameId)?.released);
  return supersededAt !== undefined && now - supersededAt < ROOM_BUILD_HOLD_MS;
}
