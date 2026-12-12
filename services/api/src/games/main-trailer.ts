import { stat } from 'node:fs/promises';
import { schema } from '@ogm/db';
import { buildDir, isComplete, resolveFile } from '@ogm/games-host/layout';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import type { MediaFile } from '../catalog/byte-range.js';

/** Resolve a confined trailer file after its build's completion marker has been checked. */
export async function completeBuildTrailerFile(directory: string): Promise<MediaFile | null> {
  try {
    const path = await resolveFile(directory, 'media/trailer-landscape.mp4');
    if (!path) return null;
    const info = await stat(path);
    return info.isFile() ? { path, bytes: info.size, mime: 'video/mp4' } : null;
  } catch {
    return null;
  }
}

/** Resolve a confined trailer file in a complete build. */
export async function buildTrailerFile(deps: AppDeps, gameId: string, buildId: string): Promise<MediaFile | null> {
  try {
    const directory = buildDir(deps.config.gamesRoot, gameId, buildId);
    return (await isComplete(directory)) ? completeBuildTrailerFile(directory) : null;
  } catch {
    return null;
  }
}

type Trailer = { url: string; file: MediaFile };

/** Locate first tested main-build trailers before release; callers must authorize viewers separately. */
export async function mainTrailers(deps: AppDeps, gameIds: string[]): Promise<Map<string, Trailer>> {
  const results = new Map<string, Trailer>();
  // With the legacy gate, the tested main build is already the viewer's playable build.
  if (!deps.config.artifactReleaseGate || !gameIds.length) return results;
  const builds = deps.db
    .select({ gameId: schema.branches.gameId, id: schema.builds.id })
    .from(schema.branches)
    .innerJoin(schema.games, eq(schema.games.id, schema.branches.gameId))
    .innerJoin(schema.builds, eq(schema.builds.id, schema.branches.latestBuildId))
    .where(
      and(
        inArray(schema.branches.gameId, gameIds),
        eq(schema.branches.name, 'main'),
        eq(schema.builds.gameId, schema.branches.gameId),
        eq(schema.builds.status, 'tested'),
        eq(schema.builds.artifact, 'present'),
        eq(schema.games.releaseState, 'coming_soon'),
        isNull(schema.games.publishedReleaseId),
        isNull(schema.games.delistedAt),
      ),
    )
    .all();
  for (let index = 0; index < builds.length; index += 8) {
    await Promise.all(
      builds.slice(index, index + 8).map(async ({ gameId, id }) => {
        const file = await buildTrailerFile(deps, gameId, id);
        if (file)
          results.set(gameId, {
            url: `/api/v1/artifacts/media/d/${encodeURIComponent(gameId)}/${encodeURIComponent(id)}/media/trailer-landscape.mp4`,
            file,
          });
      }),
    );
  }
  return results;
}

export async function mainTrailer(deps: AppDeps, gameId: string): Promise<Trailer | null> {
  return (await mainTrailers(deps, [gameId])).get(gameId) ?? null;
}
