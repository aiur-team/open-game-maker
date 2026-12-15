import type { Principal } from '@ogm/contracts';
import { authorize } from '@ogm/policy';
import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import { findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';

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
