import type { Principal } from '@ogm/contracts';
import type { Db } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import { findVisibleGame, getGameAccess, hasGameGrant, isOwner, ownerFor, type Owned } from '../games/games.js';
import { hasOwnerRights } from '../games/review-admin.js';

export function playableReportGame(deps: AppDeps, gameId: string, principal: Extract<Principal, { kind: 'user' }>) {
  const actor = actorFromPrincipal(principal);
  const game = findVisibleGame(deps.db, gameId, actor);
  requireAuthorization(
    authorize(actor, 'game.play', {
      gameId: game.id,
      ownerId: ownerFor(deps.db, game, actor.userId),
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(deps.db, game.id, actor.userId),
      gameAccess: getGameAccess(deps.db, game.id, actor.userId),
    }),
  );
  return game;
}

/** A game's reports are open to its owner and to platform admins. */
export function requireViewer(db: Db, actor: Actor, game: Owned): void {
  if (isOwner(db, game, actor.userId)) return;
  requireAuthorization(authorize(actor, 'report.view', {}));
}

/**
 * Whether the report of somebody who may edit the game starts its repair at once, in the reporter's own name: the
 * owner's and an Edit grant's does, and both need a fresh sign-in for it (#1802). An administrator without a fresh sign-in
 * still files a report on somebody else's game: it is stored and starts nothing.
 */
export function filesAsOwner(
  deps: AppDeps,
  game: Owned,
  principal: Extract<Principal, { kind: 'user' }>,
  freshSignIn: boolean | undefined,
): boolean {
  return (
    isOwner(deps.db, game, principal.userId) ||
    getGameAccess(deps.db, game.id, principal.userId) === 'edit' ||
    (freshSignIn === true && hasOwnerRights(deps, game, principal))
  );
}
