import { z } from 'zod';

/** An artist (pack vendor), style-set or pack id. */
const ScopeId = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
/** A sub-pack: its pack id and the asset-id path of a folder or kit inside it, e.g. `kenney-castle-kit/walls`. */
const SubpackId = z
  .string()
  .max(500)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9][a-z0-9._-]*)+$/u);

function unique<T extends z.ZodType<string>>(item: T) {
  return z
    .array(item)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'an id is listed more than once' });
}

export const AssetScopeRules = z
  .object({
    artists: unique(ScopeId),
    styles: unique(ScopeId),
    packs: unique(ScopeId),
    subpacks: unique(SubpackId),
  })
  .strict();
export type AssetScopeRules = z.infer<typeof AssetScopeRules>;

/**
 * `assets.scope.json` in the game's folder: which artists, styles, packs and sub-packs a game draws from (#2382).
 * A pack is in scope when it is listed, has a listed sub-pack (then only those sub-packs), or matches every
 * non-empty one of `artists` and `styles`. With nothing included every pack is in scope. Excludes always win.
 */
export const AssetScope = z
  .object({
    version: z.literal(1),
    include: AssetScopeRules,
    exclude: AssetScopeRules,
  })
  .strict();
export type AssetScope = z.infer<typeof AssetScope>;

export const EMPTY_ASSET_SCOPE: AssetScope = {
  version: 1,
  include: { artists: [], styles: [], packs: [], subpacks: [] },
  exclude: { artists: [], styles: [], packs: [], subpacks: [] },
};

/** What scope resolution needs to know about one pack (`artist`, `styles` and `subpacks` from its card). */
export type AssetScopePack = { id: string; artist: string | null; styles: string[]; subpacks: string[] };

/** The packs a scope admits; `only` narrows packs admitted through sub-packs, `excluded` drops sub-packs. */
export type ResolvedAssetScope = { packs: string[]; only: string[]; excluded: string[] };

const sorted = (ids: readonly string[]) => [...new Set(ids)].sort();

/** Stable form: every list deduplicated and sorted. */
export function normalizeAssetScope(scope: AssetScope): AssetScope {
  const rules = (value: AssetScopeRules): AssetScopeRules => ({
    artists: sorted(value.artists),
    styles: sorted(value.styles),
    packs: sorted(value.packs),
    subpacks: sorted(value.subpacks),
  });
  const parsed = AssetScope.parse(scope);
  return { version: 1, include: rules(parsed.include), exclude: rules(parsed.exclude) };
}

export function serializeAssetScope(scope: AssetScope): string {
  return `${JSON.stringify(normalizeAssetScope(scope), null, 2)}\n`;
}

const packOfSubpack = (subpack: string) => subpack.slice(0, subpack.indexOf('/'));

export function resolveAssetScope(scope: AssetScope, packs: readonly AssetScopePack[]): ResolvedAssetScope {
  const { include, exclude } = scope;
  const open = !include.artists.length && !include.styles.length && !include.packs.length && !include.subpacks.length;
  const filtered = include.artists.length > 0 || include.styles.length > 0;
  const admitted: string[] = [];
  const only: string[] = [];
  for (const pack of packs) {
    const excluded =
      exclude.packs.includes(pack.id) ||
      (pack.artist !== null && exclude.artists.includes(pack.artist)) ||
      pack.styles.some((style) => exclude.styles.includes(style));
    if (excluded) continue;
    const whole =
      open ||
      include.packs.includes(pack.id) ||
      (filtered &&
        (!include.artists.length || (pack.artist !== null && include.artists.includes(pack.artist))) &&
        (!include.styles.length || pack.styles.some((style) => include.styles.includes(style))));
    const parts = include.subpacks.filter((subpack) => packOfSubpack(subpack) === pack.id);
    if (!whole && !parts.length) continue;
    admitted.push(pack.id);
    if (!whole) only.push(...parts);
  }
  const packSet = new Set(admitted);
  return {
    packs: sorted(admitted),
    only: sorted(only),
    excluded: sorted(exclude.subpacks.filter((subpack) => packSet.has(packOfSubpack(subpack)))),
  };
}

/** True when every asset of the pack is in scope (no sub-pack narrows or drops part of it). */
export function scopeHasWholePack(resolved: ResolvedAssetScope, pack: string): boolean {
  const prefix = `${pack}/`;
  return (
    resolved.packs.includes(pack) &&
    !resolved.only.some((id) => id.startsWith(prefix)) &&
    !resolved.excluded.some((id) => id.startsWith(prefix))
  );
}

/** A reusable test for catalogue asset ids (`t1:<pack>/<path>[@variant]`). */
export function assetScopeMatcher(resolved: ResolvedAssetScope): (assetId: string) => boolean {
  const packs = new Set(resolved.packs);
  const only = new Map<string, string[]>();
  for (const subpack of resolved.only) {
    const pack = packOfSubpack(subpack);
    only.set(pack, [...(only.get(pack) ?? []), subpack]);
  }
  const under = (path: string, prefix: string) =>
    path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}@`);
  return (assetId) => {
    const path = assetId.replace(/^t\d:/u, '');
    const pack = /^[^/@]+/u.exec(path)?.[0];
    if (!pack || !packs.has(pack)) return false;
    const parts = only.get(pack);
    if (parts && !parts.some((prefix) => under(path, prefix))) return false;
    return !resolved.excluded.some((prefix) => under(path, prefix));
  };
}
