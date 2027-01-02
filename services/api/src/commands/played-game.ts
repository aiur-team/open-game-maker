import type { GameCommand, Principal } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { isCurrentGameEditor } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { findGameBySlugOrId } from '../games/slug.js';

/** Without the play link where a choice names a game that is not to be told: the link spells its name too. */
const withLink = <T extends GameCommand>(command: T, isTold: (slug: string) => boolean): T =>
  command.options.some(({ playable }) => playable?.game !== undefined && !isTold(playable.game))
    ? { ...command, play_url: undefined }
    : command;

/**
 * A request that belongs to no game names the game its choices play (#5035). Who may review that game gets its id. For
 * anyone else, and for a game that is not there, the name is left out, and the choice has no Play.
 */
export function withPlayedGames<T extends GameCommand>(
  deps: AppDeps,
  command: T,
  viewer: Extract<Principal, { kind: 'user' }>,
): T {
  const idOf = (slug: string) => {
    const game = findGameBySlugOrId(deps.db, slug);
    return game && (isReviewAdmin(deps, viewer) || isCurrentGameEditor(deps, game, viewer)) ? game.id : undefined;
  };
  const options = command.options.map((option) =>
    option.playable?.game ? { ...option, playable: { ...option.playable, game: idOf(option.playable.game) } } : option,
  );
  return { ...withLink(command, (slug) => idOf(slug) !== undefined), options };
}

/** A game's own request plays that game. A choice that names another one keeps its picture and has no Play (#5035). */
export function withOwnGame<T extends GameCommand>(deps: AppDeps, own: GameRow, command: T): T {
  const isOwn = (slug: string) => findGameBySlugOrId(deps.db, slug)?.id === own.id;
  const options = command.options.map((option) => {
    if (!option.playable?.game) return option;
    return { ...option, playable: isOwn(option.playable.game) ? { ...option.playable, game: undefined } : undefined };
  });
  return { ...withLink(command, isOwn), options };
}
