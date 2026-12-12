import { ATLAS_COLLECTION_ID, cardById, isAtlasSpriteId, toCatalogAsset, type CatalogIndex } from '@ogm/asset-cards';
import { Hono } from 'hono';
import { z } from 'zod';

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { productionCatalog } from '../catalog/production.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import { CommitUnavailable, HttpCommitClient, type CommitClient } from '../releases/commit-client.js';

export const prefix = '/api/v1';
const change = z
  .object({
    ids: z.array(z.string().min(1).max(500)).min(1).max(100),
    note: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
const dislikeChange = change.extend({
  source: z.enum(['Catalogue', 'New Game', 'Editor picks', 'Game assets', 'Chat']),
});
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

function assetById(index: CatalogIndex, id: string) {
  let ids = assetIds.get(index.assets);
  if (ids?.length !== index.assets.length) {
    ids = { length: index.assets.length, byId: new Map() };
    for (const asset of index.assets) if (!ids.byId.has(asset.id)) ids.byId.set(asset.id, asset);
    assetIds.set(index.assets, ids);
  }
  const found = ids.byId.get(id);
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

export function allowlistRoutes(
  index: () => Promise<CatalogIndex | undefined>,
  commitFor?: (c: ApiBindings['Variables']['deps']) => CommitClient,
): Hono<ApiBindings> {
  return new Hono<ApiBindings>()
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
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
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
      if ([...body.exclusions, ...body.restore].some((id) => !isAtlasSpriteId(id)))
        return c.json({ error: 'unknown_asset' }, 400);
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
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      if (
        body.ids.some((id) => {
          const asset = assetById(catalog, id);
          return !asset || asset.cardType === 'collection' || !asset.rights.uses.includes('in-game');
        })
      )
        return c.json({ error: 'unknown_asset' }, 400);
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
          ...(body.ids.some(isAtlasSpriteId) ? { restore: body.ids.filter(isAtlasSpriteId) } : {}),
        })
        .catch((error: unknown) => {
          if (error instanceof CommitUnavailable) return null;
          throw error;
        });
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok) return c.json(result, 403);
      return c.json(result);
    })
    .post('/games/:gameId/assets/allowlist/dislikes', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const game = authorizedGame(c, 'game.edit');
      if (!isCurrentGameEditor(c.get('deps'), game, principal)) return c.json({ error: 'forbidden' }, 403);
      const body = await parseBody(c, dislikeChange);
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      if (
        body.ids.some((id) => {
          const asset = assetById(catalog, id);
          return !asset || asset.cardType === 'collection';
        })
      )
        return c.json({ error: 'unknown_asset' }, 400);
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
          dislikes: [...new Set(body.ids)].map((id) => ({
            id,
            at,
            source: body.source,
            ...(body.note ? { note: body.note } : {}),
          })),
          ...(body.ids.some(isAtlasSpriteId) ? { exclusions: body.ids.filter(isAtlasSpriteId) } : {}),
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
      const body = await parseBody(c, change.omit({ note: true }));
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

export default allowlistRoutes(productionCatalog);
