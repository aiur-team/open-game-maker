import {
  PROFILES,
  profileSchema,
  SLOT_MUSIC_PHASE,
  type AssetManifest,
  type CachePlan,
  type CachePlanEntry,
  type PortableBudgets,
  type Profile,
  type Tier,
} from '@ogm/contracts';

import type { AssetBudgetReport, BuiltFileInfo } from './types.js';

const LIMITS = {
  bytes: 2 * 1024 * 1024,
  // A file count only matters as request overhead; the 2 MiB byte cap is the real mobile limit (raised for Blobs' scenery, 2026-11-09).
  files: 48,
  tris: 300_000,
  gpuTexMB: 100,
  maxTexture: 1_024,
} as const;

export function budgetReport(
  manifest: AssetManifest,
  details: Record<string, BuiltFileInfo>,
  tier: Tier,
  phase = 'boot',
  byteLimit = LIMITS.bytes,
  plan?: CachePlan,
  textureLimit: number = LIMITS.maxTexture,
): AssetBudgetReport {
  const names = new Set<string>();
  const ids = new Map<string, string>();
  for (const [id, asset] of Object.entries(manifest.assets)) {
    if ((asset.phase ?? 'boot') !== phase) continue;
    const name = asset.file[tier] ?? asset.file['*'];
    if (name) names.add(name);
    if (name) ids.set(name, id);
    for (const level of asset.lod?.[tier] ?? []) names.add(level);
  }
  for (const entry of plan?.entries ?? []) {
    if (
      (entry.assetPhasesByTier?.[tier]?.includes(phase) ?? phase === 'boot') &&
      (entry.tiers.includes('*') || entry.tiers.includes(tier))
    )
      names.add(entry.url);
  }
  let bytes = 0;
  let tris = 0;
  let gpuTexMB = 0;
  let maxTexture = 0;
  for (const name of names) {
    const file = details[name];
    if (!file) throw new Error(`budget references unknown file ${name}`);
    bytes += file.bytes;
    tris += file.tris ?? 0;
    gpuTexMB += file.gpuTexMB ?? 0;
    maxTexture = Math.max(maxTexture, file.maxTexture ?? 0);
  }
  const values = { bytes, files: names.size, tris, gpuTexMB, maxTexture };
  // The game downloads a picked song when it plays, never ahead of time, so the byte limit holds for each song. A creator
  // can add whole albums, whose total and number of files are only reported.
  const pickedMusic = phase === SLOT_MUSIC_PHASE;
  const limits = { ...LIMITS, bytes: byteLimit, maxTexture: textureLimit, ...(pickedMusic ? { files: Infinity } : {}) };
  const songs = [...ids].map(([name, id]) => ({ id, value: details[name]!.bytes }));
  const exceeded = (Object.keys(limits) as Array<keyof typeof LIMITS>).flatMap((metric) => {
    const measured = metric === 'bytes' && pickedMusic ? songs : [{ value: values[metric] }];
    return measured
      .filter(({ value }) => value > limits[metric])
      .map((item) => ({ metric, ...item, limit: limits[metric] }));
  });
  return { tier, phase, ...values, exceeded };
}

type ByteMetric = 'bundle' | 'boot';

export type ProfileBudgetReport = {
  profile: Profile;
  tier: Tier;
  bundleBytes: number;
  bootBytes: number;
  limits: Pick<PortableBudgets, ByteMetric>;
  exceeded: Array<{
    metric: ByteMetric;
    value: number;
    limit: number;
    status: 'warn' | 'fail';
    largestFiles: Array<{ path: string; bytes: number; ids?: string[] }>;
  }>;
};

function largestFiles(entries: CachePlanEntry[]): ProfileBudgetReport['exceeded'][number]['largestFiles'] {
  return [...entries]
    .sort((left, right) => right.bytes - left.bytes || left.url.localeCompare(right.url))
    .slice(0, 5)
    .map(({ sourcePath, url, bytes, ids }) => ({
      path: sourcePath ?? url,
      bytes,
      ...(ids?.length ? { ids } : {}),
    }));
}

export function profileBudgetReports(plan: CachePlan): ProfileBudgetReport[] {
  const rows: ProfileBudgetReport[] = [];
  for (const profile of profileSchema.options) {
    const { assetTiers, budgets } = PROFILES[profile];
    for (const tier of assetTiers) {
      if (!plan.tiers.includes(tier)) continue;
      const totals = plan.totals[tier];
      if (!totals) throw new Error(`cache plan is missing totals for ${tier}`);
      const entries = plan.entries.filter((entry) => entry.tiers.includes('*') || entry.tiers.includes(tier));
      // Asset residency is tier-specific and can differ from the cache's ready/stream scheduling.
      const bootEntries = entries.filter(
        (entry) => entry.assetPhasesByTier?.[tier]?.includes('boot') ?? entry.phase === 'boot',
      );
      const bundleBytes = totals.boot.bytes + totals.ready.bytes + totals.stream.bytes;
      const bootBytes = bootEntries.reduce((total, entry) => total + entry.bytes, 0);
      const limits = {
        ...(budgets.bundle === undefined ? {} : { bundle: budgets.bundle }),
        ...(budgets.boot === undefined ? {} : { boot: budgets.boot }),
      };
      const exceeded: ProfileBudgetReport['exceeded'] = [];
      for (const [metric, value, files] of [
        ['bundle', bundleBytes, entries],
        ['boot', bootBytes, bootEntries],
      ] as const) {
        const limit = limits[metric];
        if (limit === undefined || value < limit) continue;
        exceeded.push({
          metric,
          value,
          limit,
          status: value >= limit * 1.25 ? 'fail' : 'warn',
          largestFiles: largestFiles(files),
        });
      }
      rows.push({ profile, tier, bundleBytes, bootBytes, limits, exceeded });
    }
  }
  return rows;
}
