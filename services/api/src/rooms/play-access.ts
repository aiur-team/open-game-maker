import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, eq, isNull } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { canStartBuild } from '../artifacts/grants.js';
import { getGameAccess, hasGameGrant, ownerFor, requireGameVisibility } from '../games/games.js';
import { hasUnopenedInvitation } from '../invites/invites.js';
import { relayRoomOptions } from './client.js';
import type { RoomPrincipal } from './device.js';
import { recordRoomEnded } from './rooms.js';

type GameRow = typeof schema.games.$inferSelect;

/** The right to play a game, shared by hosting and joining its rooms. */
// A room is open to anyone who may play its game: no other gate (core#2270).
export function requirePlayAccess(deps: AppDeps, principal: RoomPrincipal, game: GameRow): void {
  const actor = actorFromPrincipal(principal);
  requireGameVisibility(deps.db, game, actor);
  requireAuthorization(
    authorize(actor, 'game.play', {
      ownerId: ownerFor(deps.db, game, principal.userId),
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(deps.db, game.id, principal.userId),
      gameAccess: getGameAccess(deps.db, game.id, principal.userId),
    }),
  );
}

/** The same right for joining, but a friend whose invitation still waits in their email is told so (#3963). */
export function requireJoinAccess(deps: AppDeps, principal: RoomPrincipal, game: GameRow, nowMs: number): void {
  try {
    requirePlayAccess(deps, principal, game);
  } catch (error) {
    // An opened invitation lets them into a private game and into one that is not out yet.
    const opens = error instanceof HttpError && ['private_game', 'coming_soon'].includes(error.code);
    if (!opens || !hasUnopenedInvitation(deps.db, principal.userId, game.id, nowMs)) throw error;
    throw new HttpError(403, 'invite_unopened');
  }
}

/** How many of a host's old rooms the relay is asked about at once. */
const LOST_ROOM_PROBES = 4;

/** The host's other open playing rooms on a replaced build that the relay no longer has: their end was never reported,
 * and each would keep its build open to its players (#4206). A relay that does not answer leaves them as they are.
 * Never rejects: `createRoom` does not wait for it, since a host with many old rooms would outlast the proxy. */
export async function endLostPlayingRooms(
  deps: AppDeps,
  game: typeof schema.games.$inferSelect,
  principal: RoomPrincipal,
  checked: string | undefined,
  nowMs: number,
  fetchImpl: typeof fetch,
): Promise<void> {
  try {
    const open = deps.db
      .select({ id: schema.rooms.id, buildId: schema.rooms.buildId })
      .from(schema.rooms)
      .where(
        and(
          eq(schema.rooms.gameId, game.id),
          eq(schema.rooms.ownerId, principal.userId),
          eq(schema.rooms.initialPhase, 'playing'),
          isNull(schema.rooms.endedAt),
        ),
      )
      .all()
      .filter(({ id, buildId }) => id !== checked && !canStartBuild(deps, game, principal, buildId));
    const probe = async (): Promise<void> => {
      for (let room = open.shift(); room; room = open.shift()) {
        const options = await relayRoomOptions(deps, room.id, fetchImpl).catch(() => undefined);
        if (options === null)
          recordRoomEnded(deps, room.id, { reason: 'relay_gone', endedAt: new Date(nowMs).toISOString() });
      }
    };
    await Promise.all(Array.from({ length: Math.min(LOST_ROOM_PROBES, open.length) }, probe));
  } catch (error) {
    // A sweep that fails leaves the rooms open, as a relay that does not answer does.
    deps.log({ event: 'lost-room-sweep-error', error: (error as Error).name });
  }
}
