import { PROFILES } from '@ogm/contracts';

import type { ProfileLaunchConfig } from './config.js';

const labels = {
  bundle: 'bundle',
  peak: 'peak working set',
  decodedAudio: 'peak decoded audio',
};

type Metric = keyof typeof labels;
const metrics = Object.keys(labels) as Metric[];

/** Portable standard §1.3 grants a provisional margin to the profile budgets. */
export function profileBudgetResults(
  {
    profile,
    declaredLimits,
  }: Pick<ProfileLaunchConfig, 'profile'> & {
    declaredLimits: Partial<ProfileLaunchConfig['declaredLimits']>;
  },
  measured: Partial<Record<Metric, number>>,
) {
  const profileLimits = PROFILES[profile].budgets;
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const metric of metrics) {
    const bytes = measured[metric];
    if (bytes === undefined) continue;
    const nominal = profileLimits[metric] ?? Infinity;
    const declared = declaredLimits[metric] ?? Infinity;
    const load = `${labels[metric]} is ${bytes} bytes`;
    if (bytes >= nominal * 1.25 || bytes > declared) {
      errors.push(`${load} (limit ${Math.min(nominal * 1.25, declared)} bytes)`);
    } else if (bytes > 0 && bytes >= Math.min(nominal, declared)) {
      warnings.push(`${load} (budget ${Math.min(nominal, declared)} bytes)`);
    }
  }
  return { errors, warnings };
}
