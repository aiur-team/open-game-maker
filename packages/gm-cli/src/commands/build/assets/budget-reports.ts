import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SLOT_MUSIC_BUDGET, SLOT_MUSIC_PHASE, type AssetManifest, type CachePlan, type Tier } from '@ogm/contracts';
import { budgetReport } from './budget.js';
import type { BuiltFileInfo } from './types.js';

/** The largest side a game may allow a lazy group; the Android profile's own texture limit. */
const MAX_LAZY_TEXTURE = 2_048;

export async function assetBudgetReports(
  cwd: string,
  tiers: Tier[],
  manifest: AssetManifest,
  cachePlan: CachePlan,
  details: Record<string, BuiltFileInfo>,
) {
  let lazyBudgets: Record<string, { mobile?: number; desktop?: number; maxTexture?: number }> = {};
  try {
    const game = JSON.parse(await readFile(join(cwd, 'gm.manifest.json'), 'utf8')) as {
      assetBudgets?: { lazy?: typeof lazyBudgets };
    };
    lazyBudgets = game.assetBudgets?.lazy ?? {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const phases = [
    'boot',
    ...new Set(
      Object.values(manifest.assets)
        .map((asset) => asset.phase ?? 'boot')
        .filter((phase) => phase !== 'boot'),
    ),
  ];
  return tiers
    .filter((tier) => tier !== 'mini')
    .flatMap((tier) =>
      phases.map((phase) => {
        const group = phase.slice('lazy:'.length);
        const groupKey = lazyBudgets[group] ? group : group.split('-')[0]!;
        const configured = lazyBudgets[groupKey];
        const groupEntries = cachePlan.entries.filter((entry) =>
          entry.ids?.some((id) => manifest.assets[id]?.phase === phase),
        );
        const streamOnly =
          groupEntries.some((entry) => entry.phase === 'stream') &&
          !groupEntries.some((entry) => entry.phase === 'ready');
        const ceiling = streamOnly ? (tier === 'desktop' ? 64 : 32) : tier === 'desktop' ? 4 : 1.5;
        const settingTier = tier === 'desktop' ? 'desktop' : 'mobile';
        // A new game has no gm.manifest.json to record the limit of its picked songs in (#4433).
        const defaultLimit =
          streamOnly && phase === SLOT_MUSIC_PHASE
            ? SLOT_MUSIC_BUDGET[settingTier]
            : (tier === 'desktop' ? 4 : 1.5) * 1024 * 1024;
        const limit = phase === 'boot' ? undefined : (configured?.[settingTier] ?? defaultLimit);
        if (limit !== undefined && (!Number.isFinite(limit) || limit < 0 || limit > ceiling * 1024 * 1024))
          throw new Error(
            `Invalid gm.manifest.json assetBudgets.lazy.${group} ${tier} budget (maximum ${ceiling} MiB)`,
          );
        const texture = phase === 'boot' ? undefined : (configured?.maxTexture ?? undefined);
        if (texture !== undefined && !(texture > 0 && texture <= MAX_LAZY_TEXTURE))
          throw new Error(
            `Invalid gm.manifest.json assetBudgets.lazy.${group} maxTexture (maximum ${MAX_LAZY_TEXTURE} px)`,
          );
        const report = budgetReport(manifest, details, tier, phase, limit, cachePlan, texture);
        if (phase === 'boot') return report;
        return { ...report, setting: `gm.manifest.json assetBudgets.lazy.${groupKey}.${settingTier}` };
      }),
    );
}
