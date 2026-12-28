import type { Principal } from '@ogm/contracts';
import { authorize, type Actor } from '@ogm/policy';
import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import { findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';
import { hasOwnerRights } from '../games/review-admin.js';

export function playableReportGame(deps: AppDeps, gameId: string, principal: Extract<Principal, { kind: 'user' }>) {
  const actor = actorFromPrincipal(principal);
  const game = findVisibleGame(deps.db, gameId, actor);
  requireAuthorization(
    authorize(actor, 'game.play', {
      gameId: game.id,
      ownerId: game.ownerId,
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(deps.db, game.id, actor.userId),
      gameAccess: getGameAccess(deps.db, game.id, actor.userId),
    }),
  );
  return game;
}

/** A game's reports are open to its owner and to platform admins. */
export function requireViewer(actor: Actor, game: { ownerId: string }): void {
  if (game.ownerId === actor.userId) return;
  requireAuthorization(authorize(actor, 'report.view', {}));
}

/**
 * Whether a report starts its repair at once, in the reporter's own name. An administrator without a fresh sign-in
 * still files a report on somebody else's game: it is stored and starts nothing.
 */
export function filesAsOwner(
  deps: AppDeps,
  game: { ownerId: string },
  principal: Extract<Principal, { kind: 'user' }>,
  freshSignIn: boolean | undefined,
): boolean {
  return game.ownerId === principal.userId || (freshSignIn === true && hasOwnerRights(deps, game, principal));
}
