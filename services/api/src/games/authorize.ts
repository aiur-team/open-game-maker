import type { Context } from 'hono';

import { authorize, type Action } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import type { Principal } from '@ogm/contracts';
import { gameAccesses } from './access-batch.js';
import {
  findGame,
  findVisibleGame,
  getGameAccess,
  hasGameGrant,
  isOwner,
  listGames,
  mayReachTestGame,
  ownerFor,
  type GameRow,
} from './games.js';
import { isReviewAdmin } from './review-admin.js';

// Edit rights as they stand now: the owner while still a maker, an admin, or a maker the owner set to Edit (capability
// is re-resolved from the allow list on every request).
export function isCurrentGameEditor(
  deps: ApiBindings['Variables']['deps'],
  game: GameRow,
  principal: Extract<Principal, { kind: 'user' }>,
  access?: ReturnType<typeof gameAccesses>,
): boolean {
  if (principal.capability !== 'creator' || !mayReachTestGame(deps.db, game, actorFromPrincipal(principal)))
    return false;
  if (isOwner(deps.db, game, principal.userId) || principal.platformRole === 'admin') return true;
  return (access ? access.get(game.id) : getGameAccess(deps.db, game.id, principal.userId)) === 'edit';
}

// The games a viewer may edit now, read with one access query (Resources from game select, #3050).
export function listCurrentGameEditorGames(
  deps: ApiBindings['Variables']['deps'],
  principal: Extract<Principal, { kind: 'user' }>,
): GameRow[] {
  if (principal.capability !== 'creator') return [];
  const actor = actorFromPrincipal(principal);
  const access = gameAccesses(deps.db, actor.userId);
  return listGames(deps.db, actor, access).filter((game) => isCurrentGameEditor(deps, game, principal, access));
}

// Review reads are visible across every game to platform administrators, without granting game editing access.
export function authorizedReviewGame(c: Context<ApiBindings>): GameRow {
  const principal = requirePrincipal(c, ['user']);
  if (principal.platformRole === 'qa' && principal.capability === 'player') throw new HttpError(403, 'forbidden');
  if (principal.platformRole === 'qa' && c.req.method === 'GET') return authorizedGame(c, 'game.edit');
  if (!isReviewAdmin(c.get('deps'), principal)) {
    const game = authorizedGame(c, 'game.edit');
    if (!isCurrentGameEditor(c.get('deps'), game, principal)) throw new HttpError(403, 'forbidden');
    return game;
  }
  const gameId = c.req.param('gameId');
  if (!gameId) throw new HttpError(400, 'invalid_request');
  return findGame(c.get('deps').db, gameId);
}

// Preview builds are listed to whoever may play the game (Kevin 2026-12-17); QA and review admins read as reviewers.
export function authorizedPreviewGame(c: Context<ApiBindings>): GameRow {
  const principal = requirePrincipal(c, ['user']);
  if (principal.platformRole === 'qa' || isReviewAdmin(c.get('deps'), principal)) return authorizedReviewGame(c);
  return authorizedGame(c, 'game.play');
}

// Cross-game activity is private to the owner and platform review administrators.
export function authorizedActivityGame(c: Context<ApiBindings>): GameRow {
  const game = authorizedReviewGame(c);
  const principal = requirePrincipal(c, ['user']);
  if (
    principal.capability !== 'creator' ||
    (!isOwner(c.get('deps').db, game, principal.userId) && !isReviewAdmin(c.get('deps'), principal))
  )
    throw new HttpError(403, 'forbidden');
  return game;
}

// A review verdict is reserved for the game's current editors (owner or Edit access), including after a role change.
export function authorizedCreatorReviewGame(c: Context<ApiBindings>): GameRow {
  const principal = requirePrincipal(c, ['user']);
  const game = authorizedGame(c, 'game.edit');
  if (!isCurrentGameEditor(c.get('deps'), game, principal)) throw new HttpError(403, 'forbidden');
  return game;
}

// The game the caller may act on, checked against its visibility and per-game grants. Every route that names a game in
// its path reads the row through here, so the access rules live in one place.
export function authorizedGame(c: Context<ApiBindings>, action: Action): GameRow {
  const gameId = c.req.param('gameId');
  if (!gameId) throw new HttpError(400, 'invalid_request');
  return authorizedGameById(c, action, gameId);
}

export function authorizedGameById(c: Context<ApiBindings>, action: Action, gameId: string): GameRow {
  const principal = requirePrincipal(c, ['user']);
  const qaRead = c.req.path.startsWith(`/api/v1/games/${encodeURIComponent(gameId)}/`)
    ? c.req.path.slice(`/api/v1/games/${encodeURIComponent(gameId)}/`.length)
    : '';
  const safeQaRead =
    /^(?:builds|releases|publish-checks|commands|previews(?:\/[^/]+\/design)?|review-rounds|reviews|workers|tickets\/(?:completed|[^/]+\/(?:conversation|detail)))$/u.test(
      qaRead,
    );
  if (principal.platformRole === 'qa' && c.req.method === 'GET' && action === 'game.edit' && safeQaRead) {
    const game = findGame(c.get('deps').db, gameId);
    if (game.delistedAt !== null) throw new HttpError(404, 'game_not_found');
    return game;
  }
  const access = getGameAccess(c.get('deps').db, gameId, principal.userId);
  const game = findVisibleGame(c.get('deps').db, gameId, actorFromPrincipal(principal));
  requireAuthorization(
    authorize(actorFromPrincipal(principal), action, {
      ownerId: ownerFor(c.get('deps').db, game, principal.userId),
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(c.get('deps').db, game.id, principal.userId),
      gameAccess: access,
    }),
  );
  return game;
}
