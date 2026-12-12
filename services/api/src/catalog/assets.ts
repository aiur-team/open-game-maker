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

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { catalogueUsageCount } from './usage.js';
import { audioRole, type waveformCache } from './waveforms.js';

/** The in-game grid needs neither detailed previews nor animation and source metadata. */
function tileAsset(asset: CatalogAsset) {
  const image = asset.previews.thumb ?? asset.previews.specimen ?? asset.previews.diorama ?? asset.previews.sheet;
  const pixel = asset.kind !== 'model';
  return {
    id: asset.id,
    title: asset.title,
    kind: asset.kind,
    ...(asset.cardType ? { cardType: asset.cardType } : {}),
    pack: { id: asset.pack.id, title: asset.pack.title },
    license: asset.license,
    rights: { uses: asset.rights.uses, attribution: asset.rights.attribution },
    usedIn: asset.usedIn,
    previews: image
      ? { thumb: `/api/catalog/assets/${encodeURIComponent(asset.id)}/media/tile${pixel ? '?pixel=1' : ''}` }
      : {},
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

export function catalogAssetRoutes(
  index: () => Promise<CatalogIndex | undefined>,
  waveforms?: ReturnType<typeof waveformCache>,
): Hono<ApiBindings> {
  const withWaveform = async (asset: CatalogIndex['assets'][number], catalog: CatalogIndex) => {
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
  const audioAsset = (catalog: CatalogIndex, id: string) => {
    let assets = audioIndexes.get(catalog);
    if (!assets) {
      assets = new Map();
      for (const asset of catalog.assets) if (audioRole(asset)) assets.set(asset.id, asset);
      audioIndexes.set(catalog, assets);
    }
    return assets.get(id);
  };
  return new Hono<ApiBindings>()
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
      const audioSort = c.req.query('audioSort');
      if (
        audioSort !== undefined &&
        ((audioSort !== 'title-asc' && audioSort !== 'title-desc') ||
          !kinds.length ||
          kinds.some((kind) => kind !== 'music' && kind !== 'sfx' && kind !== 'voice'))
      )
        return c.json({ error: 'invalid_audio_sort' }, 400);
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
        audioSort,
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
        const page = searchCatalogPage(source, query, limit, cursor);
        if (view !== 'tile')
          return c.json({
            ...page,
            generation: source.generation,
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
      let asset = source.assets.find((item) => item.id === c.req.param('id'));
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
