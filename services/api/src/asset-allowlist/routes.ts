import {
  ATLAS_COLLECTION_ID,
  cardById,
  existingAtlasIds,
  isAtlasSpriteId,
  toCatalogAsset,
  type CatalogIndex,
} from '@ogm/asset-cards';
import { loadEnv } from '@ogm/config';
import { Hono } from 'hono';
import { z } from 'zod';
import { assetDecisionResolver } from '@ogm/contracts';

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import type { CatalogSource } from '../catalog/cache.js';
import { productionCatalog } from '../catalog/production.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import { CommitUnavailable, HttpCommitClient, type CommitClient } from '../releases/commit-client.js';
import { taxonomyRoutes, type TaxonomyThumbnailConfig } from './taxonomy.js';

export const prefix = '/api/v1';
const change = z
  .object({
    ids: z.array(z.string().min(1).max(500)).min(1).max(100),
    note: z.string().trim().min(1).max(500).optional(),
    sourceCard: z.string().min(1).max(500).optional(),
  })
  .strict();
const dislikeChange = change.extend({
  source: z.enum(['Catalogue', 'New Game', 'Editor picks', 'Game assets', 'Chat']),
});
const decisionChange = change.extend({ state: z.enum(['allowed', 'not-yet', 'disliked']) }).strict();
const rules = z
  .object({
    packAdditions: z.array(z.string().min(1).max(500)).max(100).default([]),
    packRemovals: z.array(z.string().min(1).max(500)).max(100).default([]),
    exclusions: z.array(z.string().min(1).max(500)).max(100).default([]),
    restore: z.array(z.string().min(1).max(500)).max(100).default([]),
  })
  .strict()
  .refine(
    (body) => body.packAdditions.length + body.packRemovals.length + body.exclusions.length + body.restore.length > 0,
  );

const assetIds = new WeakMap<
  CatalogIndex['assets'],
  { length: number; byId: Map<string, CatalogIndex['assets'][number]> }
>();

function indexedAssetById(index: CatalogSource, id: string) {
  const published = index.snapshot?.asset(id);
  if (published) return published;
  let ids = assetIds.get(index.assets);
  if (ids?.length !== index.assets.length) {
    ids = { length: index.assets.length, byId: new Map() };
    for (const asset of index.assets) if (!ids.byId.has(asset.id)) ids.byId.set(asset.id, asset);
    assetIds.set(index.assets, ids);
  }
  return ids.byId.get(id);
}

function assetById(index: CatalogSource, id: string) {
  const found = indexedAssetById(index, id);
  if (found) return found;
  if (!index.atlas || !isAtlasSpriteId(id)) return undefined;
  const card = cardById(index.atlas.root, index.atlas.cards, id);
  const pack = index.packs.find((entry) => entry.id === 'angais-pixel-art-atlas');
  const collection = card?.collection ? index.atlas.cards.collections[card.collection] : undefined;
  return card &&
    pack &&
    card.status !== 'quarantined' &&
    card.status !== 'rejected' &&
    collection?.status !== 'quarantined' &&
    collection?.status !== 'rejected'
    ? {
        ...toCatalogAsset(card, 'sprite', pack, index.atlas.cards.collections[card.collection ?? '']),
        usedIn: index.usedIn?.get(id) ?? [],
      }
    : undefined;
}

/** Resolve decision subjects once, including lazy atlas rows in one SQLite query. */
function decisionAssets(index: CatalogSource, ids: readonly string[]) {
  const result = new Map<string, { pack: { id: string }; canAllow: boolean }>();
  const atlasIds: string[] = [];
  for (const id of ids) {
    const asset = indexedAssetById(index, id);
    if (asset && asset.cardType !== 'collection')
      result.set(id, { pack: asset.pack, canAllow: asset.rights.uses.includes('in-game') });
    else if (!asset && isAtlasSpriteId(id)) atlasIds.push(id);
  }
  const atlas = index.atlas;
  const pack = index.packs.find((entry) => entry.id === 'angais-pixel-art-atlas');
  const collection = atlas?.cards.collections[ATLAS_COLLECTION_ID];
  if (atlas && pack && collection && collection.status !== 'quarantined' && collection.status !== 'rejected') {
    const canAllow = collection.resolved.rights.uses.includes('in-game');
    for (const id of existingAtlasIds(atlas.root, atlasIds)) result.set(id, { pack, canAllow });
  }
  return result;
}

export function allowlistRoutes(
  index: () => Promise<CatalogSource | undefined>,
  commitFor?: (c: ApiBindings['Variables']['deps']) => CommitClient,
  thumbnails?: TaxonomyThumbnailConfig,
): Hono<ApiBindings> {
  return new Hono<ApiBindings>()
    .route('/', taxonomyRoutes(index, commitFor, thumbnails))
    .get('/games/:gameId/assets/decisions', async (c) => {
      const game = authorizedGame(c, 'game.edit');
      const ids = c.req.queries('id') ?? [];
      if (!ids.length || ids.length > 100 || ids.some((id) => !id || id.length > 500))
        return c.json({ error: 'invalid_assets' }, 400);
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const resolved = decisionAssets(catalog, ids);
      if (ids.some((id) => !resolved.has(id))) return c.json({ error: 'unknown_asset' }, 400);
      const deps = c.get('deps');
      const client =
        commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const result = await client
        .execute({
          kind: 'update_asset_allowlist',
          gameId: game.id,
          additions: [],
          removals: [],
          includePackRules: true,
          includeDecisions: true,
          includeDislikes: true,
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok || !result.allowlist || !result.decisions) return c.json({ error: 'allowlist_unavailable' }, 502);
      const resolve = assetDecisionResolver(
        result.allowlist,
        result.packRules ?? { version: 1, packs: [], excluded: [] },
        result.decisions,
        result.dislikes,
      );
      return c.json({
        assets: ids.map((id) => resolve(id, resolved.get(id)!.pack.id)),
      });
    })
    .patch('/games/:gameId/assets/decisions', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const game = authorizedGame(c, 'game.edit');
      if (!isCurrentGameEditor(c.get('deps'), game, principal)) return c.json({ error: 'forbidden' }, 403);
      const body = await parseBody(c, decisionChange);
      const catalog = await index();
      if (!catalog || (body.state === 'allowed' && catalog.snapshot?.isCurrent() === false))
        return c.json({ error: 'catalog_unavailable' }, 503);
      const resolved = decisionAssets(catalog, body.ids);
      if (body.ids.some((id) => !resolved.has(id) || (body.state === 'allowed' && !resolved.get(id)?.canAllow)))
        return c.json({ error: 'unknown_asset' }, 400);
      const at = new Date().toISOString();
      const decisions = body.ids.map((id) => ({
        id,
        state: body.state,
        at,
        decidedBy: principal.userId,
        ...(body.note ? { note: body.note } : {}),
        ...(body.sourceCard ? { sourceCard: body.sourceCard } : {}),
      }));
      const deps = c.get('deps');
      const client =
        commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const result = await client
        .execute({
          kind: 'update_asset_allowlist',
          gameId: game.id,
          additions:
            body.state === 'allowed'
              ? body.ids.map((id) => ({ id, addedBy: principal.userId, ...(body.note ? { note: body.note } : {}) }))
              : [],
          removals: body.state === 'allowed' ? [] : body.ids,
          ...(body.state === 'allowed' ? { restore: body.ids } : { exclusions: body.ids }),
          decisions,
          includeDecisions: true,
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok) return c.json(result, 403);
      if (!result.decisions) return c.json({ error: 'decisions_unavailable' }, 502);
      const saved = new Map(result.decisions.assets.map((entry) => [entry.id, entry]));
      if (body.ids.some((id) => !saved.has(id))) return c.json({ error: 'decisions_unavailable' }, 502);
      return c.json({ ok: true, sha: result.sha, assets: body.ids.map((id) => saved.get(id)!) });
    })
    .get('/games/:gameId/assets/allowlist', async (c) => {
      const game = authorizedGame(c, 'game.edit');
      const indexValue = await index();
      if (!indexValue) return c.json({ error: 'catalog_unavailable' }, 503);
      const deps = c.get('deps');
      const client =
        commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const result = await client
        .execute({
          kind: 'update_asset_allowlist',
          gameId: game.id,
          additions: [],
          removals: [],
          includePackRules: true,
          includeDislikes: true,
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok || !result.allowlist) return c.json({ error: 'allowlist_unavailable' }, 502);
      const forGame = (asset: NonNullable<ReturnType<typeof assetById>>) => ({
        ...asset,
        usedIn: asset.usedIn.filter((place) => place.game === game.slug),
      });
      const listed = new Set(result.allowlist.assets.map((entry) => entry.id));
      // Assets the game's code already uses, kept apart from the allowlist so its entries keep their meaning.
      const used = [...(indexValue.usedIn ?? [])].flatMap(([id, places]) => {
        if (listed.has(id) || !places.some((place) => place.game === game.slug)) return [];
        const asset = assetById(indexValue, id);
        return asset && asset.cardType !== 'collection' ? [forGame(asset)] : [];
      });
      return c.json({
        ...result,
        gameSlug: game.slug,
        assets: result.allowlist.assets.map((entry) => {
          const asset = assetById(indexValue, entry.id);
          return { ...entry, asset: asset ? forGame(asset) : null };
        }),
        used,
      });
    })
    .patch('/games/:gameId/assets/allowlist/rules', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const game = authorizedGame(c, 'game.edit');
      if (!isCurrentGameEditor(c.get('deps'), game, principal)) return c.json({ error: 'forbidden' }, 403);
      const body = await parseBody(c, rules);
      const catalog = await index();
      if (!catalog || ((body.packAdditions.length || body.restore.length) && catalog.snapshot?.isCurrent() === false))
        return c.json({ error: 'catalog_unavailable' }, 503);
      if (
        body.packAdditions.some((id) => {
          const pack = catalog.packs.find((item) => item.id === id);
          const collection = catalog.atlas?.cards.collections[ATLAS_COLLECTION_ID];
          return (
            id !== 'angais-pixel-art-atlas' ||
            !catalog.atlas ||
            !pack ||
            !collection ||
            collection.status === 'quarantined' ||
            collection.status === 'rejected' ||
            !collection.resolved.rights.uses.includes('in-game')
          );
        })
      )
        return c.json({ error: 'unknown_pack' }, 400);
      const restored = decisionAssets(catalog, body.restore);
      if (
        body.exclusions.some((id) => !isAtlasSpriteId(id)) ||
        body.restore.some((id) => !isAtlasSpriteId(id) || !restored.get(id)?.canAllow)
      )
        return c.json({ error: 'unknown_asset' }, 400);
      const at = new Date().toISOString();
      const deps = c.get('deps');
      const client =
        commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const result = await client
        .execute({
          kind: 'update_asset_allowlist',
          gameId: game.id,
          additions: [],
          removals: [],
          packAdditions: body.packAdditions.map((id) => ({ id, addedBy: principal.userId })),
          packRemovals: body.packRemovals,
          exclusions: body.exclusions,
          restore: body.restore,
          ...(body.restore.length
            ? {
                decisions: body.restore.map((id) => ({ id, state: 'not-yet', at, decidedBy: principal.userId })),
              }
            : {}),
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok) return c.json(result, 403);
      return c.json(result);
    })
    .post('/games/:gameId/assets/allowlist', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const game = authorizedGame(c, 'game.edit');
      if (!isCurrentGameEditor(c.get('deps'), game, principal)) return c.json({ error: 'forbidden' }, 403);
      const body = await parseBody(c, change);
      const catalog = await index();
      if (!catalog || catalog.snapshot?.isCurrent() === false) return c.json({ error: 'catalog_unavailable' }, 503);
      const resolved = decisionAssets(catalog, body.ids);
      if (body.ids.some((id) => !resolved.get(id)?.canAllow)) return c.json({ error: 'unknown_asset' }, 400);
      const deps = c.get('deps');
      const client =
        commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const result = await client
        .execute({
          kind: 'update_asset_allowlist',
          gameId: game.id,
          additions: body.ids.map((id) => ({
            id,
            addedBy: principal.userId,
            ...(body.note ? { note: body.note } : {}),
          })),
          removals: [],
          restore: body.ids,
          decisions: body.ids.map((id) => ({
            id,
            state: 'allowed' as const,
            at: new Date().toISOString(),
            decidedBy: principal.userId,
            ...(body.note ? { note: body.note } : {}),
            ...(body.sourceCard ? { sourceCard: body.sourceCard } : {}),
          })),
          preserveUnchangedDecisions: true,
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok) deps.log({ event: 'asset_allowlist_refused', gameId: game.id, reasons: result.verdict.reasons });
      return c.json(result, result.ok ? 200 : 403);
    })
    .post('/games/:gameId/assets/allowlist/dislikes', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const game = authorizedGame(c, 'game.edit');
      if (!isCurrentGameEditor(c.get('deps'), game, principal)) return c.json({ error: 'forbidden' }, 403);
      const body = await parseBody(c, dislikeChange);
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const ids = [...new Set(body.ids)];
      const resolved = decisionAssets(catalog, ids);
      if (ids.some((id) => !resolved.has(id))) return c.json({ error: 'unknown_asset' }, 400);
      const deps = c.get('deps');
      const client =
        commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const at = new Date().toISOString();
      const result = await client
        .execute({
          kind: 'update_asset_allowlist',
          gameId: game.id,
          additions: [],
          removals: [],
          dislikes: ids.map((id) => ({ id, at, source: body.source, ...(body.note ? { note: body.note } : {}) })),
          decisions: ids.map((id) => ({
            id,
            at,
            state: 'disliked' as const,
            decidedBy: principal.userId,
            ...(body.note ? { note: body.note } : {}),
            ...(body.sourceCard ? { sourceCard: body.sourceCard } : {}),
          })),
          ...(ids.some(isAtlasSpriteId) ? { exclusions: ids.filter(isAtlasSpriteId) } : {}),
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok) return c.json(result, 403);
      return c.json(result);
    })
    .delete('/games/:gameId/assets/allowlist', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const game = authorizedGame(c, 'game.edit');
      if (!isCurrentGameEditor(c.get('deps'), game, principal)) return c.json({ error: 'forbidden' }, 403);
      const body = await parseBody(c, change);
      const deps = c.get('deps');
      const client =
        commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
      const result = await client
        .execute({
          kind: 'update_asset_allowlist',
          gameId: game.id,
          additions: [],
          removals: body.ids,
          ...(body.ids.some(isAtlasSpriteId) ? { exclusions: body.ids.filter(isAtlasSpriteId) } : {}),
          decisions: body.ids.map((id) => ({
            id,
            state: 'not-yet' as const,
            at: new Date().toISOString(),
            decidedBy: principal.userId,
            ...(body.note ? { note: body.note } : {}),
            ...(body.sourceCard ? { sourceCard: body.sourceCard } : {}),
          })),
          preserveUnchangedDecisions: true,
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok) return c.json(result, 403);
      return c.json(result);
    });
}

const env = loadEnv('api', { OGM_ASSETS_ROOT: { kind: 'path', required: false } });
export default allowlistRoutes(
  productionCatalog,
  undefined,
  env.OGM_ASSETS_ROOT ? { root: env.OGM_ASSETS_ROOT } : undefined,
);
