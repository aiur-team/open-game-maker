import { and, eq, sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import type { Principal } from '@ogm/contracts';
import { prepared } from '../app/prepared.js';
import type { AppDeps } from '../app/types.js';
import { actorFromPrincipal } from '../accounts/actor.js';
import { getGameAccess, hasGameGrant, mayReachTestGame, ownerFor } from '../games/games.js';
import { canAccessDraft } from './grants.js';
import { authContextFor } from '../auth/routes.js';
import { isPlayableSnapshotBuild } from '../snapshots/playable-build.js';
import { currentPublishedBuild, publishedBuilds, recentlySupersededBuild } from './published.js';
import { isUploadPreview } from '../uploads/store.js';
import { roomHoldsBuild } from '../rooms/room-build.js';

type GrantOptions = { existingFrame?: boolean; snapshotId?: string | undefined };

/** A finished build, for all that players do with one. An upload before its release is none (#4698). */
export function findGrantableBuild(deps: AppDeps, gameId: string, buildId: string) {
  const build = presentBuild(deps, gameId, buildId);
  return build?.status === 'tested' ? build : undefined;
}

const presentBuildQuery = prepared((db: Db) =>
  db
    .select()
    .from(schema.builds)
    .where(
      and(
        eq(schema.builds.id, sql.placeholder('buildId')),
        eq(schema.builds.gameId, sql.placeholder('gameId')),
        eq(schema.builds.artifact, 'present'),
      ),
    )
    .prepare(),
);

function presentBuild(deps: AppDeps, gameId: string, buildId: string) {
  return presentBuildQuery(deps.db).get({ gameId, buildId });
}

export async function authorizedGrant(
  deps: AppDeps,
  principal: Principal,
  gameId: string,
  buildId: string,
  headers: Headers,
  options: GrantOptions = {},
): Promise<boolean> {
  return (await authorizedGrantRole(deps, principal, gameId, buildId, headers, options)) !== null;
}

export async function authorizedGrantRole(
  deps: AppDeps,
  principal: Principal,
  gameId: string,
  buildId: string,
  headers: Headers,
  options: GrantOptions = {},
): Promise<'owner' | 'player' | null> {
  if (principal.kind !== 'user') return null;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  const build = presentBuild(deps, gameId, buildId);
  if (!game || !build || !(await isComplete(buildDir(deps.config.gamesRoot, game.id, build.id)))) return null;
  const access = (): 'owner' | 'player' | null => {
    const latest = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
    const currentBuild = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
    if (
      !latest ||
      !mayReachTestGame(deps.db, latest, actorFromPrincipal(principal)) ||
      !currentBuild ||
      currentBuild.gameId !== gameId ||
      currentBuild.artifact !== 'present'
    )
      return null;
    const tested = currentBuild.status === 'tested';
    if ((tested || isUploadPreview(deps, currentBuild)) && canAccessDraft(deps, latest, principal)) return 'owner';
    if (!tested) return null;
    const released =
      options.snapshotId !== undefined
        ? isPlayableSnapshotBuild(deps, latest.id, buildId, options.snapshotId)
        : currentPublishedBuild(deps, latest.id) === buildId ||
          publishedBuilds(deps).some((item) => item.game_id === latest.id && item.build_id === buildId) ||
          (options.existingFrame === true && recentlySupersededBuild(deps, latest.id, buildId)) ||
          roomHoldsBuild(deps, latest.id, buildId, principal.userId);
    const canPlay =
      released &&
      authorize(actorFromPrincipal(principal), 'game.play', {
        ownerId: ownerFor(deps.db, latest, principal.userId),
        visibility: latest.visibility,
        releaseState: latest.releaseState,
        granted: hasGameGrant(deps.db, latest.id, principal.userId),
        gameAccess: getGameAccess(deps.db, latest.id, principal.userId),
      }).ok;
    return canPlay ? 'player' : null;
  };
  const role = access();
  if (!role) return null;
  const auth = authContextFor(deps)?.auth;
  if (auth) {
    const session = await auth.api.getSession({ headers, query: { disableRefresh: true } }).catch(() => null);
    if (!session || session.user.id !== principal.userId) return null;
  }
  // Authentication may await; a concurrent permission or release change wins.
  return access() === role ? role : null;
}
