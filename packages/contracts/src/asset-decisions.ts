import { z } from 'zod';
import type { AssetAllowlist, AssetDislike, AssetPackRules } from './assets-allowlist.js';

/** Explicit game-owned decisions; an absent entry means that no decision has been recorded. */
export const AssetDecision = z
  .object({
    id: z.string().min(1).max(500),
    state: z.enum(['allowed', 'not-yet', 'disliked']),
    at: z.iso.datetime({ offset: true }),
    decidedBy: z.string().min(1).max(200),
    note: z.string().trim().min(1).max(500).optional(),
    sourceCard: z.string().min(1).max(500).optional(),
  })
  .strict();

export const AssetDecisions = z
  .object({
    version: z.literal(1),
    assets: z.array(AssetDecision),
  })
  .strict()
  .refine((value) => new Set(value.assets.map(({ id }) => id)).size === value.assets.length, {
    message: 'duplicate asset decision id',
  });

export type AssetDecision = z.infer<typeof AssetDecision>;
export type AssetDecisions = z.infer<typeof AssetDecisions>;

export function updateAssetDecisions(current: AssetDecisions, updates: readonly AssetDecision[]): AssetDecisions {
  const entries = new Map(AssetDecisions.parse(current).assets.map((entry) => [entry.id, entry]));
  for (const entry of updates) entries.set(entry.id, AssetDecision.parse(entry));
  return AssetDecisions.parse({ version: 1, assets: [...entries.values()].sort((a, b) => a.id.localeCompare(b.id)) });
}

export function serializeAssetDecisions(value: AssetDecisions): string {
  return `${JSON.stringify(AssetDecisions.parse(value), null, 2)}\n`;
}

/** Legacy allowlist retries change a decision only when effective selection changes. */
export function changedSelectionDecisions(
  before: AssetAllowlist,
  after: AssetAllowlist,
  beforeRules: AssetPackRules,
  afterRules: AssetPackRules,
  updates: readonly AssetDecision[],
): AssetDecision[] {
  const beforeIds = new Set(before.assets.map(({ id }) => id));
  const afterIds = new Set(after.assets.map(({ id }) => id));
  const beforePacks = new Set(beforeRules.packs.map(({ id }) => id));
  const afterPacks = new Set(afterRules.packs.map(({ id }) => id));
  const beforeExcluded = new Set(beforeRules.excluded);
  const afterExcluded = new Set(afterRules.excluded);
  return updates.filter((entry) => {
    const pack = /^t\d:([^/@]+)\//u.exec(entry.id)?.[1];
    const wasSelected = !beforeExcluded.has(entry.id) && (beforeIds.has(entry.id) || (!!pack && beforePacks.has(pack)));
    const isSelected = !afterExcluded.has(entry.id) && (afterIds.has(entry.id) || (!!pack && afterPacks.has(pack)));
    return wasSelected !== isSelected;
  });
}

/** Project explicit decisions onto the browser's original dislike response shape. */
export function assetDislikesForDecisions(
  dislikes: readonly AssetDislike[],
  decisions: AssetDecisions,
): AssetDislike[] {
  const byId = new Map(dislikes.map((entry) => [entry.id, entry]));
  for (const decision of decisions.assets) {
    if (decision.state !== 'disliked') {
      byId.delete(decision.id);
      continue;
    }
    const legacy = byId.get(decision.id);
    const original = legacy && Date.parse(legacy.at) === Date.parse(decision.at) ? legacy : undefined;
    const note = decision.note ?? original?.note;
    byId.set(decision.id, {
      id: decision.id,
      at: original?.at ?? new Date(decision.at).toISOString(),
      source: original?.source ?? 'Asset decision',
      ...(note ? { note } : {}),
    });
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Resolve an asset's effective state while retaining matching decision provenance. */
export function assetDecisionResolver(
  list: AssetAllowlist,
  rules: AssetPackRules,
  decisions: AssetDecisions,
  dislikes: readonly AssetDislike[] = [],
) {
  const explicit = new Map(decisions.assets.map((entry) => [entry.id, entry]));
  const legacy = new Map(dislikes.map((entry) => [entry.id, entry]));
  const listed = new Map(list.assets.map((entry) => [entry.id, entry]));
  const packs = new Set(rules.packs.map(({ id }) => id));
  const excluded = new Set(rules.excluded);
  return (id: string, pack: string | undefined) => {
    const record = explicit.get(id);
    const allowed = !excluded.has(id) && (listed.has(id) || (!!pack && packs.has(pack)));
    const priorDislike = record ? undefined : legacy.get(id);
    const disliked = record?.state === 'disliked' || priorDislike !== undefined;
    const state = allowed ? 'allowed' : disliked ? 'disliked' : 'not-yet';
    const matching = record?.state === state ? record : undefined;
    const legacyMatch = state === 'disliked' ? priorDislike : undefined;
    return {
      id,
      state,
      at: matching?.at ?? legacyMatch?.at ?? null,
      note: matching?.note ?? legacyMatch?.note ?? (state === 'allowed' ? listed.get(id)?.note : undefined) ?? null,
      sourceCard: matching?.sourceCard ?? null,
      decidedBy: matching?.decidedBy ?? (state === 'allowed' ? listed.get(id)?.addedBy : undefined) ?? null,
    };
  };
}
