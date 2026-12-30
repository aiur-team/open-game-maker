import { ROOT_GAME_PATH } from '@ogm/contracts';

import { commitService } from '../app/commit-service.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { sceneCheckout } from '../scenes/identity.js';
import { readStudioCheckout } from './commit-reads.js';

export type GameCheckout = { checkout: string; path: string };

/** Opening the editor reads the files many times over. */
const FRESH_MS = 10_000;
type Kept = { at: number; read: Promise<string>; last?: string };
const kept = new WeakMap<AppDeps, Map<string, Kept>>();

/**
 * The studio's checkout of a game: the one of its registered builder, or for a game in a repository of its own that has
 * none, such as a copy, the one the commit service keeps. Undefined when there is none to read now. `fresh` reads again
 * for who needs what was committed a moment ago.
 */
export async function gameCheckout(
  deps: AppDeps,
  game: GameRow,
  options: { fresh?: boolean } = {},
): Promise<GameCheckout | undefined> {
  const registered = sceneCheckout(deps.db, game);
  if (registered || game.githubPath !== ROOT_GAME_PATH || !commitService(deps)) return registered;
  let games = kept.get(deps);
  if (!games) kept.set(deps, (games = new Map()));
  let entry = games.get(game.id);
  if (!entry || options.fresh || Date.now() - entry.at > FRESH_MS) {
    const { last } = entry ?? {};
    const next: Kept = { at: Date.now(), read: readStudioCheckout(deps, game.id), ...(last && { last }) };
    games.set(game.id, (entry = next));
    next.read.then(
      (path) => Object.assign(next, { at: Date.now(), last: path }),
      () => undefined,
    );
  }
  /* What was read before is better than nothing while GitHub is away. */
  const checkout = await entry.read.catch(() => entry.last);
  if (checkout === undefined && games.get(game.id) === entry) games.delete(game.id);
  return checkout === undefined ? undefined : { checkout, path: game.githubPath };
}
