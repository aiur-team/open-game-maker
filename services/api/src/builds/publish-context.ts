import { createHash } from 'node:crypto';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { catalogueAssetAccess } from '../games/listing.js';
import { currentReleaseSource } from '../releases/source-sha.js';

export function publishContext(c: Context<ApiBindings>, admitted: { jobId: string; repo: string }) {
  const deps = c.get('deps');
  const game = deps.db
    .select({
      id: schema.games.id,
      releaseId: schema.games.publishedReleaseId,
      path: schema.games.githubPath,
      visibility: schema.games.visibility,
      repoVisibility: schema.games.repoVisibility,
      slug: schema.games.slug,
    })
    .from(schema.jobs)
    .innerJoin(schema.games, eq(schema.jobs.gameId, schema.games.id))
    .where(eq(schema.jobs.id, admitted.jobId))
    .get();
  if (!game) return c.json({ error: { code: 'not_found' } }, 404);
  const repositoryHash = createHash('sha256').update(admitted.repo.toLowerCase()).digest('hex');
  const published = currentReleaseSource(deps, game.id, game.releaseId);
  return c.json({
    path: game.path,
    visibility: game.repoVisibility,
    assetVisibility:
      game.visibility === 'listed' && catalogueAssetAccess(deps.config.instanceAudience) === 'signed-in'
        ? 'private'
        : game.repoVisibility,
    slug: game.slug,
    repositoryHash,
    publishedSha: published?.sha ?? null,
    publishedReleaseId: published?.id ?? null,
    publishedTag: published?.tag ?? null,
  });
}
