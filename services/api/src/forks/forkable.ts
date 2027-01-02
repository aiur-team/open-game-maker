import { schema, type Db } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { isNull } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { gameAccesses } from '../games/access-batch.js';
import {
  findGame,
  findVisibleGame,
  getGameAccess,
  isOwner,
  listsGame,
  mayReachTestGame,
  ownerFor,
  type GameRow,
} from '../games/games.js';
import { ForkError, requireCopyTerms, requireRelease } from './fork-source.js';

type Access = ReturnType<typeof getGameAccess>;

function forkRule(db: Db, game: GameRow, actor: Actor, gameAccess: Access) {
  return authorize(actor, 'game.fork', {
    ownerId: ownerFor(db, game, actor.userId),
    visibility: game.visibility,
    releaseState: game.releaseState,
    gameAccess,
  });
}

/** Whether the caller's role and the game's access let them fork it; {@link forkRefusal} adds what the copy itself needs. */
export function mayFork(deps: Pick<AppDeps, 'db'>, game: GameRow, actor: Actor): boolean {
  return (
    game.delistedAt === null &&
    mayReachTestGame(deps.db, game, actor) &&
    forkRule(deps.db, game, actor, getGameAccess(deps.db, game.id, actor.userId)).ok
  );
}

/** The game a fork copies, or the reason there is none. */
export function requireForkSource(deps: AppDeps, gameId: string, actor: Actor): GameRow {
  const game = findGame(deps.db, gameId);
  if (!mayReachTestGame(deps.db, game, actor)) throw new ForkError('game_not_found', 404);
  // A delisted game is its owner's and admin's only, and nobody forks it.
  if (game.delistedAt !== null)
    throw isOwner(deps.db, game, actor.userId) || actor.platformRole === 'admin'
      ? new ForkError('game_delisted', 409)
      : new ForkError('game_not_found', 404);
  const rule = forkRule(deps.db, game, actor, getGameAccess(deps.db, game.id, actor.userId));
  if (!rule.ok) throw new ForkError(rule.reason, 403);
  if (!game.forkable) throw new ForkError('not_forkable', 403);
  requireCopyTerms(deps, game);
  return game;
}

/** Why the caller cannot fork this game's published release now, or null when they can. */
export function forkRefusal(deps: AppDeps, game: GameRow, actor: Actor): string | null {
  try {
    requireForkSource(deps, game.id, actor);
    if (game.publishedReleaseId === null) return 'not_published';
    requireRelease(deps, game.id, game.publishedReleaseId);
    return null;
  } catch (error) {
    if (error instanceof ForkError) return error.code;
    throw error;
  }
}

/** The game whose Forks the caller opens: one they can see, or one they may only fork. */
export function findForksGame(deps: AppDeps, gameId: string, actor: Actor): GameRow {
  try {
    return findVisibleGame(deps.db, gameId, actor);
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 404) throw error;
    const game = findGame(deps.db, gameId);
    if (!mayFork(deps, game, actor)) throw error;
    return game;
  }
}

/** Every game of the instance the caller may fork, read with one access query. */
export function listForkableGames(deps: AppDeps, actor: Actor): GameRow[] {
  const access = gameAccesses(deps.db, actor.userId);
  return deps.db
    .select()
    .from(schema.games)
    .where(isNull(schema.games.delistedAt))
    .all()
    .filter(listsGame(deps.db, actor))
    .filter((game) => forkRule(deps.db, game, actor, access.get(game.id)).ok);
}
