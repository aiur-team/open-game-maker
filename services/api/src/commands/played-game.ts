import type { GameCommand, Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { findVisibleGame } from '../games/games.js';

type Viewer = Extract<Principal, { kind: 'user' }>;

/** The id of the game with this slug, for someone who may open it. */
function openGame(deps: AppDeps, slug: string, viewer: Viewer): string | undefined {
  const row = deps.db.select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.slug, slug)).get();
  if (!row) return undefined;
  try {
    return findVisibleGame(deps.db, row.id, viewer).id;
  } catch (error) {
    if (error instanceof HttpError && [403, 404].includes(error.status)) return undefined;
    throw error;
  }
}

/**
 * A request that belongs to no game names the game its choices play (#5035). Who may open that game gets its id; for
 * anyone else, and for a game that is not there, the name is left out, and the choice has no Play.
 */
export function withPlayedGames<T extends GameCommand>(deps: AppDeps, command: T, viewer: Viewer): T {
  const options = command.options.map((option) => {
    if (option.playable?.game === undefined) return option;
    const { game: slug, ...playable } = option.playable;
    const game = openGame(deps, slug, viewer);
    return { ...option, playable: game === undefined ? playable : { ...playable, game } };
  });
  return { ...command, options };
}
