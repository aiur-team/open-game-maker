import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';

import {
  atlasDatabasePath,
  readTaxonomyThumbnailManifest,
  taxonomyThumbnailEligibility,
  type TaxonomyThumbnailManifest,
} from '@ogm/asset-cards';
import { Hono } from 'hono';

import { taxonomyThumbnailBytes, taxonomyThumbnailResponse } from '../asset-allowlist/taxonomy-thumbnails.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import type { CatalogSource } from './cache.js';
import { supportsPrivateTiles } from './private-tile-capability.js';

type Thumbnails = [key: string, digest: string, digest2x: string][];

async function eligibleGrids(catalog: CatalogSource, manifest: TaxonomyThumbnailManifest, signal?: AbortSignal) {
  const grids = Object.entries(manifest.nodes).filter(([, entry]) => entry.kind === 'grid');
  const eligible = await taxonomyThumbnailEligibility(
    catalog,
    grids.map(([, entry]) => entry),
    signal,
  );
  return grids.flatMap(([key, entry]): Thumbnails =>
    eligible(key, entry) ? [[key, entry.digest, entry.digest2x]] : [],
  );
}

type Ready = { manifest: TaxonomyThumbnailManifest; atlas: string; thumbnails: Promise<Thumbnails> };
const ready = new WeakMap<CatalogSource, Ready>();

/**
 * Checking every picture's sources takes seconds and no viewer changes the result, so a published catalogue keeps it
 * until the publication, the manifest or the atlas changes. A catalogue without a publication can change in place.
 */
export async function thumbnailList(
  catalog: CatalogSource,
  manifest: TaxonomyThumbnailManifest,
  signal?: AbortSignal,
): Promise<Thumbnails> {
  if (!catalog.snapshot) return eligibleGrids(catalog, manifest, signal);
  if (!catalog.snapshot.isCurrent()) return [];
  const atlas = catalog.atlas
    ? await stat(atlasDatabasePath(catalog.atlas.root)).then(
        (info) => `${info.ino}:${info.size}:${info.mtimeMs}`,
        () => '',
      )
    : '';
  let entry = ready.get(catalog);
  if (entry?.manifest !== manifest || entry.atlas !== atlas) {
    /* Shared by every viewer, so one who leaves does not stop it. */
    const next = { manifest, atlas, thumbnails: eligibleGrids(catalog, manifest) };
    ready.set(catalog, (entry = next));
    void next.thumbnails.catch(() => {
      if (ready.get(catalog) === next) ready.delete(catalog);
    });
  }
  const thumbnails = await entry.thumbnails;
  return catalog.snapshot.isCurrent() ? thumbnails : [];
}

/** Have the list ready before the first viewer asks for it. */
export async function warmThumbnailList(root: string, catalog: CatalogSource | undefined): Promise<void> {
  const manifest = catalog && (await readTaxonomyThumbnailManifest(root));
  if (manifest) await thumbnailList(catalog, manifest);
}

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
        const list = await thumbnailList(catalog, manifest, c.req.raw.signal).catch((error: unknown) => {
          if (c.req.raw.signal.aborted) return undefined;
          throw error;
        });
        if (!list) return new Response(null, { status: 499 });
        for (const [key, digest, digest2x] of list)
          thumbnails[key] = { url: `${c.req.path}/${digest}`, url2x: `${c.req.path}/${digest2x}` };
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
