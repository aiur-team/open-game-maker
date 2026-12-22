import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { buildGrantFlag, closedByFileGrants } from '../games/file-grants.js';
import { catalogueAssetAccess, restrictedAssets } from '../games/listing.js';
import { scanBuild } from '../gameplay/paid-integrations.js';
import { paidApisDuringGameplay } from '../gameplay/policy.js';
import { ReleaseError } from './errors.js';
import type { ReleaseRuntime } from './service.js';

export type ReleasePolicy = Pick<typeof schema.games.$inferSelect, 'visibility' | 'repoVisibility'>;

export const releasePolicyFields = {
  visibility: schema.games.visibility,
  repoVisibility: schema.games.repoVisibility,
};

export function privateInstanceDelivery(deps: AppDeps, game: ReleasePolicy): boolean {
  return game.visibility === 'listed' && catalogueAssetAccess(deps.config.instanceAudience) === 'signed-in';
}

/** What the commit service's release gate may take into account for this build. */
export function releaseGateFlags(
  deps: AppDeps,
  game: ReleasePolicy,
  build: Parameters<typeof buildGrantFlag>[1],
): { privateInstance?: true; hostFileGrants?: true } {
  return { ...(privateInstanceDelivery(deps, game) ? { privateInstance: true } : {}), ...buildGrantFlag(deps, build) };
}

export async function requireReleasePolicy(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  { id, artifactPath }: Pick<typeof schema.builds.$inferSelect, 'id' | 'artifactPath'>,
  game: ReleasePolicy & Pick<typeof schema.games.$inferSelect, 'githubPath'>,
  paidApisAllowed?: boolean,
): Promise<void> {
  if (closedByFileGrants(deps.db, id)) {
    const detail = 'a listed game cannot use a build that may hold files the host granted it; run gm publish again';
    throw new ReleaseError('rights', 422, { rights: [{ code: 'rights', detail }] });
  }
  const integrations = await scanBuild(artifactPath);
  if (integrations.credentials.length > 0) throw new ReleaseError('provider_credential', 422);
  if (integrations.paid.length > 0 && !(paidApisAllowed ?? paidApisDuringGameplay(deps.db)))
    throw new ReleaseError('paid_integration', 422);
  const privateDelivery = privateInstanceDelivery(deps, game);
  const access = catalogueAssetAccess(deps.config.instanceAudience);
  const restricted = game.visibility === 'listed' ? restrictedAssets(artifactPath, access) : [];
  if (restricted.length > 0) {
    const rights = restricted.map((id) => ({
      code: 'rights' as const,
      detail: `${id}: rights prohibit redistribution`,
    }));
    throw new ReleaseError('rights', 422, { rights });
  }
  const rights = await runtime.checkRights(
    artifactPath,
    privateDelivery ? 'private' : game.repoVisibility,
    game.githubPath,
  );
  if (rights.length) throw new ReleaseError('rights', 422, { rights });
}

export function requireSameReleasePolicy(checked: ReleasePolicy, current: ReleasePolicy): void {
  if (checked.visibility !== current.visibility || checked.repoVisibility !== current.repoVisibility)
    throw new ReleaseError('release_policy_changed', 409);
}

export function requireSamePaidReleasePolicy(deps: AppDeps, checked: boolean | undefined): void {
  if (checked !== undefined && checked !== paidApisDuringGameplay(deps.db))
    throw new ReleaseError('release_policy_changed', 409);
}

export function requireCurrentReleasePolicy(
  deps: AppDeps,
  gameId: string,
  expectedReleaseId: string | null,
  policy: ReleasePolicy,
  requireListed?: boolean,
): void {
  const current = deps.db
    .select({ publishedReleaseId: schema.games.publishedReleaseId, ...releasePolicyFields })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .get();
  if (!current || current.publishedReleaseId !== expectedReleaseId) throw new ReleaseError('pointer_moved', 409);
  if (requireListed && current.visibility !== 'listed') throw new ReleaseError('game_unpublished', 409);
  requireSameReleasePolicy(policy, current);
}
