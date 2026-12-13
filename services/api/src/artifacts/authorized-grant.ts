import { and, eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import type { Principal } from '@ogm/contracts';
import type { AppDeps } from '../app/types.js';
import { actorFromPrincipal } from '../accounts/actor.js';
import { getGameAccess, hasGameGrant } from '../games/games.js';
import { canAccessDraft, issueGrant } from './grants.js';
import { currentPublishedBuild, publishedBuilds } from './published.js';
import { isPlayableSnapshotBuild } from '../snapshots/playable-build.js';

export function findGrantableBuild(deps: AppDeps, gameId: string, buildId: string) {
  return deps.db
    .select()
    .from(schema.builds)
    .where(
      and(
        eq(schema.builds.id, buildId),
        eq(schema.builds.gameId, gameId),
        eq(schema.builds.status, 'tested'),
        eq(schema.builds.artifact, 'present'),
      ),
    )
    .get();
}

export async function authorizedGrant(
  deps: AppDeps,
  principal: Principal,
  gameId: string,
  buildId: string,
  headers: Headers,
  snapshotId?: string,
): Promise<string | null> {
  if (principal.kind !== 'user') return null;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  const build = findGrantableBuild(deps, gameId, buildId);
  if (!game || !build || !(await isComplete(buildDir(deps.config.gamesRoot, game.id, build.id)))) return null;
  const owner = canAccessDraft(deps, game, principal);
  const snapshotAccess = snapshotId !== undefined && isPlayableSnapshotBuild(deps, game.id, build.id, snapshotId);
  if (!owner && snapshotId !== undefined && !snapshotAccess) return null;
  const released =
    currentPublishedBuild(deps, game.id) === build.id ||
    publishedBuilds(deps).some((item) => item.game_id === game.id && item.build_id === build.id) ||
    snapshotAccess;
  const canPlay =
    !!released &&
    authorize(actorFromPrincipal(principal), 'game.play', {
      ownerId: game.ownerId,
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(deps.db, game.id, principal.userId),
      gameAccess: getGameAccess(deps.db, game.id, principal.userId),
    }).ok;
  if (!owner && !canPlay) return null;
  return issueGrant(
    deps,
    game.id,
    build.id,
    principal.userId,
    headers,
    owner ? undefined : 'player',
    !owner && snapshotAccess ? snapshotId : undefined,
  );
}
