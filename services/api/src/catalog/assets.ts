import { createHash } from 'node:crypto';

import {
  CATALOG_KINDS,
  CATALOG_RIGHTS,
  CatalogCursorExpired,
  cardById,
  decodeCatalogCursor,
  searchCatalogPage,
  toCatalogAsset,
  type CatalogIndex,
  type CatalogKind,
  type CatalogQuery,
  type CatalogRightsFilter,
  type CatalogAsset,
} from '@ogm/asset-cards';
import { PACK_USE_TAGS, useSchema } from '@ogm/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { requirePrincipal } from '../app/principal.js';
import { parseBody } from '../app/validate.js';
import type { ApiBindings } from '../app/types.js';
import type { CatalogSource } from './cache.js';
import { tileImage } from './tile-image.js';
import { catalogueUsageCount } from './usage.js';
import { audioRole, type waveformCache } from './waveforms.js';

const browserId = z.string().min(1).max(500);
const browserRequest = z.strictObject({
  path: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/)).max(4),
  q: z.string().max(200).optional(),
  packs: z.array(browserId).max(50).optional(),
  results: z.boolean().optional(),
  includeWaveforms: z.literal(false).optional(),
  facetsOnly: z.boolean().optional(),
  kinds: z.array(z.enum(CATALOG_KINDS)).max(CATALOG_KINDS.length).optional(),
  types: z.array(browserId).max(50).optional(),
  tag: z.enum(PACK_USE_TAGS.map(({ id }) => id)).optional(),
  use: z.literal('in-game').optional(),
  view: z.enum(['iso', 'topdown', 'side']).optional(),
  sort: z.enum(['az', 'za']).optional(),
  editorKind: z.enum(['animation', 'music', 'sfx']).optional(),
  editorRig: z.string().max(200).optional(),
  editorStyle: z.string().max(100).optional(),
  cursor: z.string().max(256).optional(),
  allowed: z
    .strictObject({
      ids: z.array(browserId).max(20_000),
      packs: z.array(browserId).max(100),
      excluded: z.array(browserId).max(20_000),
    })
    .optional(),
});

/** The in-game grid needs neither detailed previews nor animation and source metadata. */
function tileThumbnail({ id, kind }: Pick<CatalogAsset, 'id' | 'kind'>): string {
  return `/api/catalog/assets/${encodeURIComponent(id)}/media/tile${kind !== 'model' ? '?pixel=1' : ''}`;
}

function tileAsset(asset: CatalogAsset) {
  const image = tileImage(asset);
  return {
    id: asset.id,
    title: asset.title,
    kind: asset.kind,
    ...(asset.cardType ? { cardType: asset.cardType } : {}),
    pack: { id: asset.pack.id, title: asset.pack.title },
    license: asset.license,
    rights: { uses: asset.rights.uses, attribution: asset.rights.attribution },
    usedIn: asset.usedIn,
    previews: image ? { thumb: tileThumbnail(asset) } : {},
  };
}

/** Editor grids need only enough extra metadata to validate the server-filtered candidates. */
function editorTileAsset(asset: CatalogAsset) {
  const tile = tileAsset(asset);
  return {
    ...tile,
    ...(asset.unindexed ? { unindexed: true } : {}),
    ...(asset.rigId ? { rigId: asset.rigId } : {}),
    ...(asset.targetRigId ? { targetRigId: asset.targetRigId } : {}),
    ...(asset.clips.length ? { clips: asset.clips.slice(0, 1) } : {}),
    previews: { ...tile.previews, ...(asset.previews.source ? { source: asset.previews.source } : {}) },
  };
}

/** Browsing plays the short intake clip; the original is played only when no clip exists yet (#3443). */
function browsePlayback(asset: CatalogAsset, source: string | undefined) {
  if (asset.previews.loop) return { loop: asset.previews.loop };
  if (asset.previews.clip) return { clip: asset.previews.clip };
  return source ? { source } : {};
}

export function catalogAssetRoutes(
  index: () => Promise<CatalogSource | undefined>,
  waveforms?: ReturnType<typeof waveformCache>,
): Hono<ApiBindings> {
  const withWaveform = async (
    asset: CatalogAsset,
    catalog: CatalogIndex,
  ): Promise<CatalogAsset & { waveform?: { url: string; source?: string; peaks?: number[] } }> => {
    const role = audioRole(asset);
    if (!waveforms || !role) return asset;
    const cached = await waveforms.describe(asset, catalog);
    return {
      ...asset,
      waveform: {
        url: `/api/catalog/assets/${encodeURIComponent(asset.id)}/waveform${cached ? `?v=${cached.revision}` : ''}`,
        ...(cached ? { source: asset.previews[role] } : {}),
        ...(cached?.peaks ? { peaks: cached.peaks } : {}),
      },
    };
  };
  // Most pages request many waveforms at once; index only audio entries once per catalogue generation.
  const audioIndexes = new WeakMap<CatalogIndex, Map<string, CatalogIndex['assets'][number]>>();
  const audioAsset = (catalog: CatalogSource, id: string) => {
    if (catalog.snapshot) {
      const asset = catalog.snapshot.asset(id);
      return asset && audioRole(asset) ? asset : undefined;
    }
    let assets = audioIndexes.get(catalog);
    if (!assets) {
      assets = new Map();
      for (const asset of catalog.assets) if (audioRole(asset)) assets.set(asset.id, asset);
      audioIndexes.set(catalog, assets);
    }
    return assets.get(id);
  };
  const packArt = new WeakMap<CatalogIndex, Map<string, string>>();
  const browserTile = async (asset: CatalogAsset, catalog: CatalogSource, includeWaveforms = true) => {
    const audio = audioRole(asset);
    const waveform = includeWaveforms ? (await withWaveform(asset, catalog)).waveform : undefined;
    const tile = tileAsset(asset);
    let image = tile.previews.thumb;
    if (!image && audio) {
      if (catalog.snapshot) {
        const cover = catalog.snapshot.scope.audioArt.get(asset.pack.id);
        if (cover) image = tileThumbnail(cover);
      } else {
        let artwork = packArt.get(catalog);
        if (!artwork) {
          artwork = new Map();
          for (const candidate of catalog.assets) {
            if (candidate.cardType !== 'collection' && (!audioRole(candidate) || artwork.has(candidate.pack.id)))
              continue;
            const cover = tileAsset(candidate).previews.thumb;
            if (cover) artwork.set(candidate.pack.id, cover);
          }
          packArt.set(catalog, artwork);
        }
        image = artwork.get(asset.pack.id);
      }
    }
    return {
      ...tile,
      style: asset.style,
      type: asset.type,
      durationSeconds: asset.durationSeconds,
      rigId: asset.rigId,
      targetRigId: asset.targetRigId,
      previews: {
        ...(image ? { thumb: image } : {}),
        ...(audio ? browsePlayback(asset, waveform?.source) : {}),
      },
      ...(waveform ? { waveform } : {}),
    };
  };
  return new Hono<ApiBindings>()
    .post(
      '/browser',
      async (c, next) => {
        requirePrincipal(c, ['user']);
        return next();
      },
      bodyLimit({ maxSize: 4 * 1024 * 1024 }),
      async (c) => {
        const body = await parseBody(c, browserRequest);
        if (body.cursor && !decodeCatalogCursor(body.cursor)) return c.json({ error: 'invalid_cursor' }, 400);
        if ((body.editorRig || body.editorStyle) && !body.editorKind)
          return c.json({ error: 'invalid_editor_query' }, 400);
        const source = await index();
        if (!source) return c.json({ error: 'catalog_unavailable' }, 503);
        try {
          // The client may narrow this signed-in catalogue by IDs. All game edits still use the authorized allowlist API.
          const query: CatalogQuery = {
            browse: {
              path: body.path,
              view: body.view,
              sort: body.sort,
              mode: body.facetsOnly ? 'facets' : body.results ? 'results' : 'categories',
            },
            words: body.q,
            packs: body.packs,
            kinds: body.kinds,
            types: body.types,
            editorKind: body.editorKind,
            editorRig: body.editorRig || undefined,
            styles: body.editorStyle ? [body.editorStyle, 'any'] : undefined,
            tag: body.tag,
            use: body.use,
            allowedIds: body.allowed?.ids,
            allowedPacks: body.allowed?.packs,
            excludedIds: body.allowed?.excluded,
          };
          const page = source.snapshot
            ? await source.snapshot.search(query, 48, body.cursor, !body.cursor)
            : searchCatalogPage(source, query, 48, body.cursor, !body.cursor);
          const { assets, nextCursor, facets, browser } = page;
          const categories =
            body.results || body.facetsOnly
              ? []
              : await Promise.all(
                  (browser?.categories ?? []).map(async ({ samples, ...category }) => ({
                    ...category,
                    samples: await Promise.all(samples.map((asset) => browserTile(asset, source))),
                  })),
                );
          return c.json({
            trail: browser?.trail ?? [],
            views: browser?.views ?? [],
            packs: facets.pack,
            tags: facets.tag,
            categories,
            assets:
              body.facetsOnly || (categories.length && !body.results)
                ? []
                : await Promise.all(
                    assets.map(async (asset) => {
                      const tile = await browserTile(asset, source, body.includeWaveforms !== false);
                      if (!body.editorKind) return tile;
                      const editorTile = editorTileAsset(asset);
                      return { ...editorTile, ...tile, previews: { ...editorTile.previews, ...tile.previews } };
                    }),
                  ),
            generation: source.generation,
            nextCursor: body.facetsOnly || (categories.length && !body.results) ? null : nextCursor,
            ...(body.editorKind ? { editorFilterApplied: true } : {}),
          });
        } catch (error) {
          if (error instanceof CatalogCursorExpired) return c.json({ error: 'cursor_expired', restart: true }, 409);
          throw error;
        }
      },
    )
    .get('/identity', async (c) => {
      requirePrincipal(c, ['user']);
      const source = await index();
      if (!source) return c.json({ error: 'catalog_unavailable' }, 503);
      const { version, startedAtMs } = c.get('deps');
      return c.json({ generation: source.generation, version, startedAtMs });
    })
    .get('/usage', async (c) => {
      requirePrincipal(c, ['user']);
      const packs = c.req.queries('pack') ?? [];
      if (!packs.length || packs.length > 100 || packs.some((pack) => !/^[a-z0-9][a-z0-9-]*$/.test(pack)))
        return c.json({ error: 'invalid_packs' }, 400);
      const ai = c.req.query('aiGenerated');
      if (ai !== undefined && ai !== 'true' && ai !== 'false') return c.json({ error: 'invalid_ai_generated' }, 400);
      const source = await index();
      if (!source) return c.json({ error: 'catalog_unavailable' }, 503);
      return c.json({ count: catalogueUsageCount(source, new Set(packs), ai !== 'false') });
    })
    .get('/assets', async (c) => {
      requirePrincipal(c, ['user']);
      const kinds = c.req.queries('kind') ?? [];
      if (kinds.some((kind) => !CATALOG_KINDS.includes(kind as CatalogKind)))
        return c.json({ error: 'invalid_kind' }, 400);
      const [packs, styles, types, genres] = (['pack', 'style', 'type', 'genre'] as const).map(
        (key) => c.req.queries(key) ?? [],
      );
      if ([kinds, packs, styles, types, genres].some((values) => values.length > 50))
        return c.json({ error: 'invalid_filter' }, 400);
      if (genres.some((genre) => !/^[a-z0-9][a-z0-9-]{0,39}$/.test(genre)))
        return c.json({ error: 'invalid_genre' }, 400);
      const limitText = c.req.query('limit') ?? '10';
      const limit = Number(limitText);
      if (!/^\d+$/.test(limitText) || !Number.isInteger(limit) || limit < 1 || limit > 100)
        return c.json({ error: 'invalid_limit' }, 400);
      const view = c.req.query('view');
      if (view !== undefined && view !== 'tile') return c.json({ error: 'invalid_view' }, 400);
      const use = c.req.query('use');
      if (use !== undefined && use !== 'all' && !useSchema.safeParse(use).success)
        return c.json({ error: 'invalid_use' }, 400);
      const tag = c.req.query('tag');
      if (tag !== undefined && !PACK_USE_TAGS.some(({ id }) => id === tag))
        return c.json({ error: 'invalid_tag' }, 400);
      const rights = c.req.query('rights');
      if (rights && !CATALOG_RIGHTS.includes(rights as CatalogRightsFilter))
        return c.json({ error: 'invalid_rights' }, 400);
      const words = c.req.query('q');
      if (words !== undefined && words.length > 200) return c.json({ error: 'invalid_query' }, 400);
      const editorKind = c.req.query('editorKind');
      const editorRig = c.req.query('editorRig');
      if (editorKind !== undefined && !['animation', 'music', 'sfx'].includes(editorKind))
        return c.json({ error: 'invalid_editor_kind' }, 400);
      if (editorRig !== undefined && (!editorKind || editorRig.length > 200))
        return c.json({ error: 'invalid_editor_rig' }, 400);
      const source = await index();
      if (!source) return c.json({ error: 'catalog_unavailable' }, 503);
      const query: CatalogQuery = {
        words,
        kinds: kinds.length ? (kinds as CatalogKind[]) : undefined,
        packs: packs.length ? packs : undefined,
        styles: styles.length ? styles : undefined,
        types: types.length ? types : undefined,
        genres: genres.length ? genres : undefined,
        license: c.req.query('license'),
        rightsFilter: rights as CatalogRightsFilter | undefined,
        use: use === 'all' ? undefined : (use ?? 'in-game'),
        tag,
        editorKind: editorKind as CatalogQuery['editorKind'],
        editorRig: editorRig || undefined,
      };
      const ai = c.req.query('aiGenerated');
      if (ai !== undefined && ai !== 'true' && ai !== 'false') return c.json({ error: 'invalid_ai_generated' }, 400);
      if (ai !== undefined) query.aiGenerated = ai === 'true';
      const cursor = c.req.query('cursor');
      if (cursor && !decodeCatalogCursor(cursor)) return c.json({ error: 'invalid_cursor' }, 400);
      try {
        const page = source.snapshot
          ? await source.snapshot.search(query, limit, cursor)
          : searchCatalogPage(source, query, limit, cursor);
        if (view !== 'tile')
          return c.json({
            ...page,
            assets: await Promise.all(page.assets.map((asset) => withWaveform(asset, source))),
            ...(editorKind ? { editorFilterApplied: true } : {}),
          });
        const body = JSON.stringify({
          assets: page.assets.map((asset) => (editorKind ? editorTileAsset(asset) : tileAsset(asset))),
          facets: { license: page.facets.license },
          nextCursor: page.nextCursor,
          ...(editorKind ? { editorFilterApplied: true } : {}),
        });
        const etag = `"${createHash('sha256').update(body).digest('hex')}"`;
        c.header('Cache-Control', 'private, no-cache');
        c.header('ETag', etag);
        if (c.req.header('if-none-match') === etag) return c.body(null, 304);
        c.header('Content-Type', 'application/json');
        return c.body(body);
      } catch (error) {
        // The catalogue was rebuilt or the cursor belongs to another query: start again from page one.
        if (error instanceof CatalogCursorExpired) return c.json({ error: 'cursor_expired', restart: true }, 409);
        throw error;
      }
    })
    .get('/assets/:id/waveform', async (c) => {
      requirePrincipal(c, ['user']);
      const source = await index();
      if (!source) return c.json({ error: 'catalog_unavailable' }, 503);
      const asset = audioAsset(source, c.req.param('id'));
      if (!asset || !waveforms) return c.json({ error: 'not_found' }, 404);
      const result = await Promise.race([
        waveforms
          .get(asset, source)
          .then((peaks) => (peaks ? { peaks } : { pending: true as const, retryAfterMs: 60_000 })),
        new Promise<{ pending: true }>((resolve) => setTimeout(() => resolve({ pending: true }), 1000)),
      ]);
      return c.json(result, 'pending' in result ? 202 : 200);
    })
    .get('/assets/:id', async (c) => {
      requirePrincipal(c, ['user']);
      const source = await index();
      if (!source) return c.json({ error: 'catalog_unavailable' }, 503);
      const id = c.req.param('id');
      let asset = source.snapshot?.asset(id) ?? source.assets.find((item) => item.id === id);
      if (!asset && source.atlas) {
        const card = cardById(source.atlas.root, source.atlas.cards, c.req.param('id'));
        const pack = source.packs.find((item) => item.id === 'angais-pixel-art-atlas');
        if (card && pack)
          asset = {
            ...toCatalogAsset(card, 'sprite', pack, source.atlas.cards.collections[card.collection ?? '']),
            usedIn: source.usedIn?.get(card.id) ?? [],
          };
      }
      return asset ? c.json(await withWaveform(asset, source)) : c.json({ error: 'not_found' }, 404);
    })
    .get('/packs', async (c) => {
      requirePrincipal(c, ['user']);
      const source = await index();
      return source ? c.json({ packs: source.packs }) : c.json({ error: 'catalog_unavailable' }, 503);
    })
    .get('/packs/:id', async (c) => {
      requirePrincipal(c, ['user']);
      const source = await index();
      if (!source) return c.json({ error: 'catalog_unavailable' }, 503);
      const pack = source.packs.find((item) => item.id === c.req.param('id'));
      return pack ? c.json(pack) : c.json({ error: 'not_found' }, 404);
    });
}
