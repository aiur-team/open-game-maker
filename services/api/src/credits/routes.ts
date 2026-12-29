import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Hono } from 'hono';
import { z } from 'zod';

import { packOf } from '@ogm/asset-cards';
import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import { loadEnv } from '@ogm/config';
import { collectCreditsDocuments, creditsDocumentSchema, type CreditsDocument } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, inArray } from 'drizzle-orm';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseQuery } from '../app/validate.js';
import { listGames } from '../games/games.js';

export const prefix = '/api/v1';

const segment = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
const querySchema = z
  .object({ gameId: segment.optional(), buildId: segment.optional(), view: z.literal('display').optional() })
  .strict()
  .refine((query) => (query.gameId === undefined) === (query.buildId === undefined), {
    message: 'gameId and buildId must be provided together',
  });

async function readCredits(artifactPath: string): Promise<CreditsDocument> {
  try {
    return creditsDocumentSchema.parse(JSON.parse(await readFile(join(artifactPath, 'credits.json'), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(409, 'credits_unavailable');
    throw error;
  }
}

export function creditsRoutes(assetsRoot?: string) {
  return new Hono<ApiBindings>().get('/credits', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const query = parseQuery(c, querySchema);
    const db = c.get('deps').db;
    // Credits cover the games the caller can see (core#2272).
    const visible = listGames(db, actorFromPrincipal(principal)).map((game) => game.id);
    const common = db
      .select({ artifactPath: schema.builds.artifactPath })
      .from(schema.games)
      .innerJoin(schema.builds, eq(schema.builds.gameId, schema.games.id));

    const rows =
      query.gameId !== undefined && query.buildId !== undefined
        ? common
            .where(
              and(
                inArray(schema.games.id, visible),
                eq(schema.games.id, query.gameId),
                eq(schema.builds.id, query.buildId),
                eq(schema.builds.status, 'tested'),
                eq(schema.builds.artifact, 'present'),
              ),
            )
            .all()
        : common
            .innerJoin(
              schema.branches,
              and(
                eq(schema.branches.gameId, schema.games.id),
                eq(schema.branches.name, 'main'),
                eq(schema.branches.latestBuildId, schema.builds.id),
              ),
            )
            .where(
              and(
                inArray(schema.games.id, visible),
                eq(schema.builds.status, 'tested'),
                eq(schema.builds.artifact, 'present'),
              ),
            )
            .all();

    if (query.gameId !== undefined && rows.length === 0) throw new HttpError(404, 'credits_not_found');
    /* Two games can credit one pack differently; the list shows both. */
    const credits = collectCreditsDocuments(
      await Promise.all(rows.map(({ artifactPath }) => readCredits(artifactPath))),
    );
    // Display credits use the build document directly. Enrich legacy documents
    // from the published collections for the credited packs.
    const collectionPacks = credits.packs.filter((pack) => !pack.aiGenerated).map((pack) => pack.pack);
    if (assetsRoot && query.view !== 'display' && collectionPacks.length > 0) {
      const index = await readPublishedCards(assetsRoot, { collectionPacks });
      const generatedPacks = new Set(
        Object.values(index?.collections ?? {})
          .filter((card) => card.generation?.method === 'ai')
          .map((card) => packOf(card.id)),
      );
      credits.packs = credits.packs.map((pack) =>
        generatedPacks.has(pack.pack) ? { ...pack, aiGenerated: true } : pack,
      );
    }
    return c.json(credits);
  });
}

const env = loadEnv('api', { OGM_ASSETS_ROOT: { kind: 'path', required: false } });
export default creditsRoutes(env.OGM_ASSETS_ROOT);
