import { authorize } from '@ogm/policy';
import type { Context } from 'hono';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { getGameAccess, hasGameGrant, mayReachTestGame, ownerFor, type GameRow } from './games.js';
import { findGameBySlugOrId } from './slug.js';

/** The game that a short link names, for somebody who may play it. */
export function requirePlayLink(c: Context<ApiBindings>, ref: string): { game: GameRow; userId: string } {
  const { db } = c.get('deps');
  const game = findGameBySlugOrId(db, ref);
  if (!game) throw new HttpError(404, 'game_not_found');
  if (game.delistedAt !== null) throw new HttpError(404, 'game_not_found');
  const current = c.get('principal');
  if (game.test && current.kind === 'anonymous') throw new HttpError(404, 'game_not_found');
  if (game.releaseState === 'coming_soon' && current.kind === 'anonymous') throw new HttpError(403, 'coming_soon');
  const principal = requirePrincipal(c, ['user']);
  if (!mayReachTestGame(db, game, actorFromPrincipal(principal))) throw new HttpError(404, 'game_not_found');
  requireAuthorization(
    authorize(actorFromPrincipal(principal), 'game.play', {
      ownerId: ownerFor(db, game, principal.userId),
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(db, game.id, principal.userId),
      gameAccess: getGameAccess(db, game.id, principal.userId),
    }),
  );
  return { game, userId: principal.userId };
}
