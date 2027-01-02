import { schema, type Db } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { PublishFailure } from '../builds/publish-failure.js';
import type { BaseDocSource } from '../design/base-doc.js';
import { poolForRelease } from '../scenes/packaged-pool.js';
import { keepReleasePool } from '../scenes/release-pool.js';
import { ReleaseError } from './errors.js';
import type { ReleaseTagInput } from './release-tag.js';

/** The scenes finished now, for a release of this build (#3947); null when its own file holds exactly those. */
export async function releaseScenes(
  deps: AppDeps,
  source: BaseDocSource,
  { id, gameId }: Pick<typeof schema.builds.$inferSelect, 'id' | 'gameId'>,
): Promise<string | null> {
  const manifest = await source.manifest(gameId, id).catch((error: Error) => {
    deps.log({ event: 'release_scenes_unknown', gameId, buildId: id, reason: error.message });
    return undefined;
  });
  try {
    return (await poolForRelease(deps, gameId, id, manifest)) ?? null;
  } catch (error) {
    if (!(error instanceof PublishFailure)) throw error;
    deps.log({ event: 'release_scenes_refused', gameId, buildId: id, reason: error.message });
    throw new ReleaseError(error.message.split(':')[0]!, 409);
  }
}

/** The scenes of a release: the ones a save kept while it waited for a check, otherwise the ones finished now. */
export const scenesFor = async (
  deps: AppDeps,
  source: BaseDocSource,
  build: Parameters<typeof releaseScenes>[2],
  kept: string | null | undefined,
): Promise<string | undefined> => (kept === undefined ? await releaseScenes(deps, source, build) : kept) ?? undefined;

/** `scenes`: the release's own, when its build's file holds others. */
export type ReleaseInput = ReleaseTagInput & { scenes?: string | undefined };

export function insertRelease(
  db: Db,
  row: typeof schema.releases.$inferInsert,
  { scenes }: Pick<ReleaseInput, 'scenes'>,
): void {
  db.insert(schema.releases).values(row).run();
  keepReleasePool(db, row.id, scenes);
}
