import { createHash } from 'node:crypto';

import { readTaxonomyThumbnailManifest, taxonomyThumbnailEligibility } from '@ogm/asset-cards';
import { Hono } from 'hono';

import { taxonomyThumbnailBytes, taxonomyThumbnailResponse } from '../asset-allowlist/taxonomy-thumbnails.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import type { CatalogSource } from './cache.js';
import { supportsPrivateTiles } from './private-tile-capability.js';

export function catalogThumbnailRoutes(
  root: string | undefined,
  index: () => Promise<CatalogSource | undefined>,
  capability?: () => Promise<boolean>,
) {
  return new Hono<ApiBindings>()
    .get('/taxonomy/thumbnails', async (c) => {
      requirePrincipal(c, ['user']);
      const thumbnails: Record<string, { url: string; url2x: string }> = {};
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const manifest = root && (await readTaxonomyThumbnailManifest(root).catch(() => undefined));
      const { commitInternalUrl, commitServiceToken } = c.get('deps').config;
      if (manifest && (await (capability?.() ?? supportsPrivateTiles(commitInternalUrl, commitServiceToken)))) {
        const grids = Object.entries(manifest.nodes).filter(([, entry]) => entry.kind === 'grid');
        const eligible = await taxonomyThumbnailEligibility(
          catalog,
          grids.map(([, entry]) => entry),
          c.req.raw.signal,
        ).catch((error: unknown) => {
          if (c.req.raw.signal.aborted) return undefined;
          throw error;
        });
        if (!eligible) return new Response(null, { status: 499 });
        for (const [key, entry] of grids) {
          if (eligible(key, entry))
            thumbnails[key] = { url: `${c.req.path}/${entry.digest}`, url2x: `${c.req.path}/${entry.digest2x}` };
        }
      }
      // The list is about 0.3 MB and rarely changes. A proxy that compresses it marks its ETag weak (`W/`).
      const body = JSON.stringify({ version: 1, thumbnails });
      const etag = `"${createHash('sha256').update(body).digest('hex')}"`;
      c.header('Cache-Control', 'private, no-cache');
      c.header('ETag', etag);
      if (c.req.header('if-none-match')?.replace(/^W\//u, '') === etag) return c.body(null, 304);
      c.header('Content-Type', 'application/json');
      return c.body(body);
    })
    .get('/taxonomy/thumbnails/:digest', async (c) => {
      requirePrincipal(c, ['user']);
      const digest = c.req.param('digest');
      if (!root || !/^[a-f0-9]{64}$/u.test(digest)) return c.json({ error: 'not_found' }, 404);
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const { commitInternalUrl, commitServiceToken } = c.get('deps').config;
      if (!(await (capability?.() ?? supportsPrivateTiles(commitInternalUrl, commitServiceToken))))
        return c.json({ error: 'not_found' }, 404);
      const bytes = await taxonomyThumbnailBytes(root, catalog, digest, 'grid').catch(() => undefined);
      if (!bytes) return c.json({ error: 'not_found' }, 404);
      return taxonomyThumbnailResponse(bytes, digest, c.req.header('if-none-match'));
    });
}
