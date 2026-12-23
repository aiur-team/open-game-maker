import type { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { getGameAccess, hasGameGrant, requireGameVisibility } from '../games/games.js';
import { hasUnopenedInvitation } from '../invites/invites.js';
import type { RoomPrincipal } from './device.js';

type GameRow = typeof schema.games.$inferSelect;

/** The right to play a game, shared by hosting and joining its rooms. */
// A room is open to anyone who may play its game: no other gate (core#2270).
export function requirePlayAccess(deps: AppDeps, principal: RoomPrincipal, game: GameRow): void {
  const actor = actorFromPrincipal(principal);
  requireGameVisibility(game, actor);
  requireAuthorization(
    authorize(actor, 'game.play', {
      ownerId: game.ownerId,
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
