import { schema } from '@ogm/db';
import type { Principal } from '@ogm/contracts';
import { authorize } from '@ogm/policy';
import { and, eq } from 'drizzle-orm';

import { actorFromPrincipal } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import type { MediaFile } from '../catalog/byte-range.js';
import { getGameAccess, hasGameGrant, mayReachTestGame, ownerFor } from '../games/games.js';
import { gameMediaBuilds } from '../games/media.js';
import { buildTrailerFile, mainTrailer } from '../games/main-trailer.js';

/** An early-access player may read the selected trailer, without receiving a grant for its build. */
export async function authorizedCardTrailer(
  deps: AppDeps,
  principal: Principal,
  gameId: string,
  buildId: string,
): Promise<MediaFile | null> {
  if (principal.kind !== 'user') return null;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (
    !game ||
    !mayReachTestGame(deps.db, game, actorFromPrincipal(principal)) ||
    game.delistedAt !== null ||
    game.releaseState !== 'coming_soon'
  )
    return null;
  const canPlay = authorize(actorFromPrincipal(principal), 'game.play', {
    ownerId: ownerFor(deps.db, game, principal.userId),
    visibility: game.visibility,
    releaseState: game.releaseState,
    granted: hasGameGrant(deps.db, gameId, principal.userId),
    gameAccess: getGameAccess(deps.db, gameId, principal.userId),
  }).ok;
  if (!canPlay) return null;
  const cardBuildId = gameMediaBuilds(deps, [gameId])[0]?.buildId;
  if (cardBuildId) {
    const cardBuild = deps.db
      .select({ id: schema.builds.id })
      .from(schema.builds)
      .where(
        and(
          eq(schema.builds.id, cardBuildId),
          eq(schema.builds.gameId, gameId),
          eq(schema.builds.status, 'tested'),
          eq(schema.builds.artifact, 'present'),
        ),
      )
      .get();
    const cardFile = cardBuild && (await buildTrailerFile(deps, gameId, cardBuild.id));
    if (cardFile) return cardBuildId === buildId ? cardFile : null;
  }
  const requested = `/api/v1/artifacts/media/d/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/media/trailer-landscape.mp4`;
  const main = await mainTrailer(deps, gameId);
  return main?.url === requested ? main.file : null;
}
