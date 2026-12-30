import { z } from 'zod';

/** A game's asset choices, beside its `assets.lock.json`, so that every copy and version of the game has its own. */
export const ASSET_CHOICE_FILES = [
  'assets.allow.json',
  'assets.pack-rules.json',
  'assets.dislikes.json',
  'assets.scope.json',
  'assets.decisions.json',
] as const;

/** The game-owned selection of catalogue assets, independent of the assets actually shipped. */
export const AssetAllowlistEntry = z
  .object({
    id: z.string().min(1),
    addedBy: z.string().min(1),
    note: z.string().min(1).optional(),
  })
  .strict();

export const AssetAllowlist = z
  .object({
    version: z.literal(1),
    assets: z.array(AssetAllowlistEntry),
  })
  .strict()
  .refine((list) => new Set(list.assets.map((entry) => entry.id)).size === list.assets.length, {
    message: 'duplicate asset id',
  });

export type AssetAllowlist = z.infer<typeof AssetAllowlist>;
export type AssetAllowlistEntry = z.infer<typeof AssetAllowlistEntry>;

export const AssetDislike = z.strictObject({
  id: z.string().min(1).max(500),
  at: z.iso.datetime(),
  note: z.string().min(1).max(500).optional(),
  source: z.string().min(1).max(100),
});
export type AssetDislike = z.infer<typeof AssetDislike>;

export const AssetDislikes = z
  .array(AssetDislike)
  .refine((entries) => new Set(entries.map(({ id }) => id)).size === entries.length, {
    message: 'duplicate disliked asset id',
  });

/** Stored separately so older strict readers can continue reading assets.allow.json. */
export const AssetPackRules = z
  .object({
    version: z.literal(1),
    packs: z.array(AssetAllowlistEntry),
    excluded: z.array(z.string().min(1)),
    revision: z.string().min(1).optional(),
  })
  .strict()
  .refine((rules) => new Set(rules.packs.map(({ id }) => id)).size === rules.packs.length, {
    message: 'duplicate pack id',
  })
  .refine((rules) => new Set(rules.excluded).size === rules.excluded.length, {
    message: 'duplicate excluded asset id',
  });
export type AssetPackRules = z.infer<typeof AssetPackRules>;

/** Stable serialization shared by the app and CLI. Existing entries retain their attribution. */
export function updateAssetAllowlist(
  current: AssetAllowlist,
  additions: readonly AssetAllowlistEntry[],
  removals: readonly string[] = [],
): AssetAllowlist {
  const entries = new Map(AssetAllowlist.parse(current).assets.map((entry) => [entry.id, entry]));
  for (const id of removals) entries.delete(id);
  for (const entry of additions) {
    const checked = AssetAllowlistEntry.parse(entry);
    if (!entries.has(checked.id)) entries.set(checked.id, checked);
  }
  return AssetAllowlist.parse({
    version: 1,
    assets: [...entries.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  });
}

export function updateAssetPackRules(
  current: AssetPackRules,
  policy: {
    packAdditions?: readonly AssetAllowlistEntry[];
    packRemovals?: readonly string[];
    exclusions?: readonly string[];
    restore?: readonly string[];
  },
): AssetPackRules {
  const packs = new Map(AssetPackRules.parse(current).packs.map((entry) => [entry.id, entry]));
  for (const id of policy.packRemovals ?? []) packs.delete(id);
  for (const entry of policy.packAdditions ?? []) {
    const checked = AssetAllowlistEntry.parse(entry);
    if (!packs.has(checked.id)) packs.set(checked.id, checked);
  }
  const excluded = new Set(current.excluded);
  for (const id of policy.restore ?? []) excluded.delete(id);
  for (const id of policy.exclusions ?? []) excluded.add(id);
  return AssetPackRules.parse({
    version: 1,
    ...(current.revision ? { revision: current.revision } : {}),
    packs: [...packs.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    excluded: [...excluded].sort(),
  });
}

export function serializeAssetPackRules(rules: AssetPackRules): string {
  return `${JSON.stringify(AssetPackRules.parse(rules), null, 2)}\n`;
}

export function serializeAssetAllowlist(list: AssetAllowlist): string {
  return `${JSON.stringify(AssetAllowlist.parse(list), null, 2)}\n`;
}
