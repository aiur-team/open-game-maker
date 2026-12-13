import {
  TAXONOMY,
  TaxonomyCursorExpired,
  catalogTaxonomyPage,
  type CatalogIndex,
  type TaxonomyBranch,
} from '@ogm/asset-cards';
import { Hono } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { supportsPrivateTiles } from '../catalog/private-tile-capability.js';
import { authorizedGame } from '../games/authorize.js';
import { cachedTaxonomyTree } from './taxonomy-cache.js';
import { taxonomyOptions, type TaxonomyCommitFor } from './taxonomy-options.js';
import { taxonomyThumbnailBytes, taxonomyThumbnailNodes } from './taxonomy-thumbnails.js';

export type TaxonomyThumbnailConfig = { root: string; supportsPrivateTiles?: () => Promise<boolean> };

function thumbnailServingAvailable(config: TaxonomyThumbnailConfig, deps: ApiBindings['Variables']['deps']) {
  const { commitInternalUrl, commitServiceToken } = deps.config;
  return config.supportsPrivateTiles?.() ?? supportsPrivateTiles(commitInternalUrl, commitServiceToken);
}

export function taxonomyRoutes(
  index: () => Promise<CatalogIndex | undefined>,
  commitFor?: TaxonomyCommitFor,
  thumbnails?: TaxonomyThumbnailConfig,
) {
  return new Hono<ApiBindings>()
    .get('/games/:gameId/assets/taxonomy', async (c) => {
      const request = await taxonomyOptions(c, commitFor);
      if (request instanceof Response) return request;
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const pending = cachedTaxonomyTree(catalog, request.options);
      if (!pending) {
        c.header('Retry-After', '2');
        return c.json({ error: 'taxonomy_busy' }, 503);
      }
      const tree = await pending;
      const nodes = await taxonomyThumbnailNodes(
        thumbnails?.root,
        catalog,
        tree.nodes,
        `${c.req.path}/thumbnails`,
      ).catch(() => tree.nodes);
      const available =
        thumbnails && nodes !== tree.nodes && (await thumbnailServingAvailable(thumbnails, c.get('deps')));
      c.header('Cache-Control', 'private, no-store');
      return c.json({ scope: request.scope, ...tree, nodes: available ? nodes : tree.nodes });
    })
    .get('/games/:gameId/assets/taxonomy/thumbnails/:digest', async (c) => {
      authorizedGame(c, 'game.edit');
      const digest = c.req.param('digest');
      if (!thumbnails || !/^[a-f0-9]{64}$/u.test(digest)) return c.json({ error: 'not_found' }, 404);
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const bytes = await taxonomyThumbnailBytes(thumbnails.root, catalog, digest).catch(() => undefined);
      if (!bytes) return c.json({ error: 'not_found' }, 404);
      if (!(await thumbnailServingAvailable(thumbnails, c.get('deps')))) return c.json({ error: 'not_found' }, 404);
      const etag = `"${digest}"`;
      const headers = {
        'Cache-Control': 'private, max-age=0, must-revalidate, immutable',
        ETag: etag,
        Vary: 'Cookie, Authorization',
      };
      if (c.req.header('if-none-match') === etag) return new Response(null, { status: 304, headers });
      return new Response(new Uint8Array(bytes), {
        headers: { ...headers, 'Content-Type': 'image/webp', 'Content-Length': String(bytes.length) },
      });
    })
    .get('/games/:gameId/assets/taxonomy/assets', async (c) => {
      const request = await taxonomyOptions(c, commitFor);
      if (request instanceof Response) return request;
      const type = c.req.query('type');
      const pack = c.req.query('pack');
      const look = c.req.query('look');
      const family = c.req.query('family');
      const content = c.req.query('content');
      const audioKind = c.req.query('audioKind');
      const audioStyle = c.req.query('audioStyle');
      const validLabel = (value: string | undefined) => !!value && value.length <= 200;
      const known = (value: string | undefined, labels: { id: string }[]) =>
        value === 'unknown' || (!!value && labels.some((label) => label.id === value));
      if (
        (type !== 'visual' && type !== 'audio' && type !== 'other') ||
        !pack ||
        !/^[a-z0-9][a-z0-9-]*$/u.test(pack) ||
        (type === 'visual' &&
          (!known(look, TAXONOMY.looks) || !validLabel(family) || !known(content, TAXONOMY.content))) ||
        (type === 'visual' && (audioKind !== undefined || audioStyle !== undefined)) ||
        (type === 'audio' && (!known(audioKind, TAXONOMY.audio) || !validLabel(audioStyle))) ||
        (type === 'audio' && (look !== undefined || family !== undefined || content !== undefined)) ||
        (type === 'other' && [look, family, content, audioKind, audioStyle].some((value) => value !== undefined))
      )
        return c.json({ error: 'invalid_taxonomy_branch' }, 400);
      const limitText = c.req.query('limit') ?? '50';
      const limit = Number(limitText);
      if (!/^\d+$/u.test(limitText) || !Number.isInteger(limit) || limit < 1 || limit > 100)
        return c.json({ error: 'invalid_limit' }, 400);
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const branch: TaxonomyBranch = { type, pack, look, family, content, audioKind, audioStyle };
      try {
        const page = await catalogTaxonomyPage(catalog, request.options, branch, limit, c.req.query('cursor'));
        c.header('Cache-Control', 'private, no-store');
        return c.json({
          scope: request.scope,
          ...page,
          assets: page.assets.map((asset) => ({
            ...asset,
            usedIn: asset.usedIn.filter((entry) => entry.game === request.gameSlug),
          })),
        });
      } catch (error) {
        if (error instanceof TaxonomyCursorExpired) return c.json({ error: 'cursor_expired', restart: true }, 409);
        throw error;
      }
    });
}
