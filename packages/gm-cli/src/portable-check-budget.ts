import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PROFILES, profileSchema, type PortableBudgets, type Profile } from '@ogm/contracts';
import { tierSchema } from '@ogm/contracts/assets';
import { z } from 'zod';

import type { PortableFinding } from './portable-check.js';

const PROFILE_REPORT = 'public/assets/budget-report.json';
const LEGACY_REPORT = 'public/assets/budget.json';
const MiB = 1024 ** 2;
const metric = z.number().nonnegative();
const profileRows = z.array(
  z.object({ profile: profileSchema, tier: tierSchema, bundleBytes: metric, bootBytes: metric }),
);
const legacyRows = z.array(
  z.object({ tier: tierSchema, phase: z.string().optional(), bytes: metric, gpuTexMB: metric, maxTexture: metric }),
);

export function checkPortableBudget(
  root: string,
  profile: Profile,
  tightening: PortableBudgets | undefined,
): PortableFinding[] {
  const { budgets, assetTiers } = PROFILES[profile];
  const issues: PortableFinding[] = [];
  const add = (file: string, severity: PortableFinding['severity'], code: string, message: string) =>
    issues.push({ code, severity, profile, file, message });
  const check = (file: string, key: keyof PortableBudgets, amount: number, tier: string) => {
    const limit = Math.min(budgets[key] ?? Infinity, tightening?.[key] ?? Infinity);
    if (amount < limit || (amount === 0 && limit === 0)) return;
    const level = amount >= limit * 1.25 ? 'error' : 'warning';
    const suffix = key === 'maxTexture' ? 'px' : 'bytes';
    add(file, level, 'asset-budget', `${tier} ${key} is ${amount} ${suffix}; ${profile} budget is ${limit} ${suffix}.`);
  };

  const read = <Row>(file: string, schema: z.ZodType<Row[]>): Row[] | undefined => {
    const path = join(root, file);
    if (!existsSync(path)) return;
    try {
      return schema.parse(JSON.parse(readFileSync(path, 'utf8')) as unknown);
    } catch {
      add(
        file,
        'error',
        'budget-report-invalid',
        'The latest asset budget report is invalid. Run gm build assets again.',
      );
      return [];
    }
  };
  const byProfile = read(PROFILE_REPORT, profileRows);
  const byTier = read(LEGACY_REPORT, legacyRows);
  if (!byProfile && !byTier) {
    add(
      PROFILE_REPORT,
      'warning',
      'budget-report-missing',
      `Run gm build assets for ${assetTiers.join(' or ')} to verify asset budgets.`,
    );
    return issues;
  }

  const byteRows = (byProfile ?? []).filter((row) => row.profile === profile && assetTiers.includes(row.tier));
  const textureRows = (byTier ?? []).filter((row) => assetTiers.includes(row.tier));
  if (!byteRows.length && !textureRows.length && !issues.length)
    add(
      byProfile ? PROFILE_REPORT : LEGACY_REPORT,
      'warning',
      'budget-tier-missing',
      `The latest asset report has no ${profile} tier data.`,
    );
  for (const row of byteRows) {
    check(PROFILE_REPORT, 'bundle', row.bundleBytes, row.tier);
    check(PROFILE_REPORT, 'boot', row.bootBytes, row.tier);
  }
  const profileByteTiers = new Set(byteRows.map((row) => row.tier));
  for (const row of textureRows) {
    if (!profileByteTiers.has(row.tier) && (row.phase ?? 'boot') === 'boot')
      check(LEGACY_REPORT, 'boot', row.bytes, row.tier);
    check(LEGACY_REPORT, 'gpuTextures', Math.round(row.gpuTexMB * MiB), row.tier);
    check(LEGACY_REPORT, 'maxTexture', row.maxTexture, row.tier);
  }
  return issues;
}
