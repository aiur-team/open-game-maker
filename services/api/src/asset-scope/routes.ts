import { catalogScopeDetails, loadFamilies, type CatalogIndex } from '@ogm/asset-cards';
import { AssetScope, resolveAssetScope } from '@ogm/contracts';
import { Hono } from 'hono';
import { z } from 'zod';

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import type { CatalogSource } from '../catalog/cache.js';
import { productionCatalog } from '../catalog/production.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import { CommitUnavailable, HttpCommitClient, type CommitClient } from '../releases/commit-client.js';

export const prefix = '/api/v1';

const body = z.object({ scope: AssetScope }).strict();

type Option = { id: string; label: string; packs: number; assets: number };
type PackOption = {
  id: string;
  title: string;
  artist: string | null;
  styles: string[];
  subpacks: { id: string; label: string; assets: number }[];
  assets: number;
  previews: CatalogIndex['assets'][number]['previews'] | null;
};
type Options = { artists: Option[]; styles: Option[]; packs: PackOption[] };

const cached = new WeakMap<CatalogIndex['assets'], Options>();

const artistNames = new Map([
  ['kaykit', 'KayKit'],
  ['smallscaleint', 'SmallScaleInt'],
]);

function labelFromId(id: string): string {
  return id
    .replaceAll('-', ' ')
    .replace(/\blowpoly\b/gu, 'low-poly')
    .replace(/\b[23]d\b/gu, (dimension) => dimension.toUpperCase())
    .replace(/^[a-z]/u, (initial) => initial.toUpperCase());
}

function artistLabel(id: string, vendor: string): string {
  const name = vendor.trim();
  const vendorId = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return artistNames.get(id) ?? (vendorId === id && name !== id ? name : labelFromId(id));
}

/** Artists, styles, packs and sub-packs a scope can name, with counts and one preview per pack (#2382). */
export function scopeOptions(index: CatalogSource): Options {
  const hit = cached.get(index.assets);
  if (hit) return hit;
  const { previews, subpackAssets } = index.snapshot?.scope ?? catalogScopeDetails(index.assets, index.packs);
  const styleLabels = new Map(
    loadFamilies().flatMap((family) => [family, ...family.sets].map(({ id, label }) => [id, label] as const)),
  );
  const artists = new Map<string, Option>();
  const styles = new Map<string, Option>();
  const packs: PackOption[] = [];
  for (const pack of index.packs) {
    const assets = Object.values(pack.counts).reduce((sum: number, n) => sum + (n ?? 0), 0);
    const artist = pack.artist ?? null;
    if (artist) {
      const entry = artists.get(artist) ?? { id: artist, label: artistLabel(artist, pack.vendor), packs: 0, assets: 0 };
      entry.packs += 1;
      entry.assets += assets;
      artists.set(artist, entry);
    }
    for (const style of pack.styles ?? []) {
      const entry = styles.get(style) ?? {
        id: style,
        label: styleLabels.get(style) ?? labelFromId(style),
        packs: 0,
        assets: 0,
      };
      entry.packs += 1;
      entry.assets += assets;
      styles.set(style, entry);
    }
    packs.push({
      id: pack.id,
      title: pack.title,
      artist,
      styles: pack.styles ?? [],
      subpacks: (pack.subpacks ?? []).map((id) => ({
        id,
        label: id.slice(pack.id.length + 1),
        assets: subpackAssets.get(id) ?? 0,
      })),
      assets,
      previews: previews.get(pack.id) ?? null,
    });
  }
  const byLabel = (a: { label?: string; title?: string; id: string }, b: typeof a) =>
    (a.label ?? a.title ?? a.id).localeCompare(b.label ?? b.title ?? b.id) || a.id.localeCompare(b.id);
  const result = {
    artists: [...artists.values()].sort(byLabel),
    styles: [...styles.values()].sort(byLabel),
    packs: packs.sort(byLabel),
  };
  cached.set(index.assets, result);
  return result;
}

const KEYS = ['artists', 'styles', 'packs', 'subpacks'] as const;

/** Ids the request adds that the catalogue does not know; ids already saved may stay after a pack leaves. */
function unknownIds(next: AssetScope, saved: AssetScope, options: Options): string[] {
  const known: Record<(typeof KEYS)[number], Set<string>> = {
    artists: new Set(options.artists.map(({ id }) => id)),
    styles: new Set(options.styles.map(({ id }) => id)),
    packs: new Set(options.packs.map(({ id }) => id)),
    subpacks: new Set(options.packs.flatMap((pack) => pack.subpacks.map(({ id }) => id))),
  };
  const savedIds = (key: (typeof KEYS)[number]) => new Set([...saved.include[key], ...saved.exclude[key]]);
  return KEYS.flatMap((key) => {
    const kept = savedIds(key);
    return [...next.include[key], ...next.exclude[key]].filter((id) => !known[key].has(id) && !kept.has(id));
  });
}

export function assetScopeRoutes(
  index: () => Promise<CatalogSource | undefined>,
  commitFor?: (c: ApiBindings['Variables']['deps']) => CommitClient,
): Hono<ApiBindings> {
  const client = (deps: ApiBindings['Variables']['deps']) =>
    commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
  const read = (deps: ApiBindings['Variables']['deps'], gameId: string, scope?: AssetScope) =>
    client(deps)
      .execute({
        kind: 'update_asset_allowlist',
        gameId,
        additions: [],
        removals: [],
        includeScope: true,
        ...(scope ? { scope } : {}),
      })
      .catch((error: unknown) => {
        if (error instanceof CommitUnavailable) return null;
        throw error;
      });
  return new Hono<ApiBindings>()
    .get('/games/:gameId/assets/scope', async (c) => {
      const game = authorizedGame(c, 'game.edit');
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const result = await read(c.get('deps'), game.id);
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok || !result.scope) return c.json({ error: 'scope_unavailable' }, 502);
      const options = scopeOptions(catalog);
      return c.json({
        gameSlug: game.slug,
        scope: result.scope,
        resolved: resolveAssetScope(result.scope, catalog.packs),
        ...options,
      });
    })
    .put('/games/:gameId/assets/scope', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const game = authorizedGame(c, 'game.edit');
      if (!isCurrentGameEditor(c.get('deps'), game, principal)) return c.json({ error: 'forbidden' }, 403);
      const { scope } = await parseBody(c, body);
      const catalog = await index();
      if (!catalog) return c.json({ error: 'catalog_unavailable' }, 503);
      const deps = c.get('deps');
      const saved = await read(deps, game.id);
      if (!saved) return c.json({ error: 'commit_unavailable' }, 502);
      if (!saved.ok || !saved.scope) return c.json({ error: 'scope_unavailable' }, 502);
      const unknown = unknownIds(scope, saved.scope, scopeOptions(catalog));
      if (unknown.length) return c.json({ error: 'unknown_scope_id', ids: unknown.slice(0, 20) }, 400);
      const result = await read(deps, game.id, scope);
      if (!result) return c.json({ error: 'commit_unavailable' }, 502);
      if (!result.ok) return c.json(result, 403);
      return c.json({
        ok: true,
        sha: result.sha,
        scope: result.scope,
        resolved: result.scope ? resolveAssetScope(result.scope, catalog.packs) : undefined,
      });
    });
}

export default assetScopeRoutes(productionCatalog);
