import type { Principal } from '@ogm/contracts';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import { gameAccesses, playGrants } from '../games/access-batch.js';
import { gameCreatorNames, ownerFor } from '../games/games.js';
import { gameMedia } from '../games/media.js';
import { cardBuilds, publicCardMedia } from '../games/public-card.js';
import { listForkableGames } from './forkable.js';

/**
 * The games a maker may fork but not play: their name and picture, and nothing that opens or changes the original.
 * A game they can play is in their library already, with its Forks.
 */
export async function forkableCards(
  deps: AppDeps,
  principal: Extract<Principal, { kind: 'user' }>,
  apiOrigin: string | undefined,
) {
  const actor = actorFromPrincipal(principal);
  const access = gameAccesses(deps.db, actor.userId);
  const granted = playGrants(deps.db, actor.userId);
  const games = listForkableGames(deps, actor).filter(
    (game) =>
      !authorize(actor, 'game.play', {
        ownerId: ownerFor(deps.db, game, actor.userId),
        visibility: game.visibility,
        releaseState: game.releaseState,
        granted: granted.has(game.id),
        gameAccess: access.get(game.id),
      }).ok,
  );
  const media = await gameMedia(
    deps,
    games.map((game) => game.id),
    undefined,
    undefined,
    cardBuilds(deps, games),
  );
  const names = gameCreatorNames(deps.db, games);
  return games.map((game) => {
    const { logoInArt, logoUrl, logoImage, coverUrl, coverImage } =
      publicCardMedia(game.id, media.get(game.id), apiOrigin) ?? {};
    return {
      id: game.id,
      title: game.title,
      creatorName: names.get(game.id) ?? 'Player',
      visibility: game.visibility,
      releaseState: game.releaseState,
      createdAt: game.createdAt,
      logoInArt,
      logoUrl,
      logoImage,
      coverUrl,
      coverImage,
    };
  });
}
