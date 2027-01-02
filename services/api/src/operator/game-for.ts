import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { findGameBySlugOrId } from '../games/slug.js';

/** The game an operator's request names, or a 404. */
export function gameFor(deps: AppDeps, ref: string) {
  const game = findGameBySlugOrId(deps.db, ref);
  if (!game) throw new HttpError(404, 'game_not_found');
  return game;
}
