import { tierSchema, type Tier } from '@ogm/contracts';

import { UsageError } from '../../../command.js';

export function parseTiers(value: unknown): Tier[] {
  if (typeof value !== 'string') throw new UsageError('--tier needs a comma-separated list', 'gm build assets');
  const tiers = [
    ...new Set(
      value
        .split(',')
        .map((tier) => tier.trim())
        .filter(Boolean),
    ),
  ];
  if (tiers.length === 0 || tiers.some((tier) => !tierSchema.safeParse(tier).success)) {
    throw new UsageError('--tier must contain desktop, mobile, low, or mini', 'gm build assets --tier mini');
  }
  if (tiers.includes('mini') && tiers.length > 1) {
    throw new UsageError('build the mini tier separately for its sprite sheet format', 'gm build assets --tier mini');
  }
  return tiers as Tier[];
}

export function parseBudget(value: unknown, tiers: Tier[]): Tier {
  if (value === undefined) return tiers.includes('mobile') ? 'mobile' : tiers[0]!;
  const parsed = tierSchema.safeParse(value);
  if (!parsed.success)
    throw new UsageError('--budget must be desktop, mobile, low, or mini', 'gm build assets --budget mobile');
  if (!tiers.includes(parsed.data)) {
    throw new UsageError(`--budget ${parsed.data} is not in --tier`, `gm build assets --tier ${parsed.data}`);
  }
  return parsed.data;
}
