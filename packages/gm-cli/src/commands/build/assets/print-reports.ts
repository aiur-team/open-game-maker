import type { Tier } from '@ogm/contracts';

import type { GmCommand } from '../../../command.js';
import type { ProfileBudgetReport } from './budget.js';
import type { AssetBudgetReport } from './types.js';

export function legacyViolations(report: AssetBudgetReport) {
  return report.exceeded.filter((item) => report.phase !== 'boot' || item.metric !== 'bytes');
}

export function printReports(
  ctx: Pick<Parameters<GmCommand['run']>[0], 'out' | 'err'>,
  reports: AssetBudgetReport[],
  profiles: ProfileBudgetReport[],
  budgetTier: Tier,
): void {
  /* Printed after both tables: a CI log that shows only the last lines of a failed step must show why it failed. */
  const exceeded: string[] = [];
  if (reports.length > 0) ctx.out('tier  bytes  files  tris  gpuTexMB  maxTexture');
  for (const report of reports) {
    ctx.out(
      `${report.tier} ${report.phase ?? 'boot'}  ${report.bytes}  ${report.files}  ${report.tris}  ${report.gpuTexMB.toFixed(2)}  ${report.maxTexture}`,
    );
    for (const item of report.tier === budgetTier ? legacyViolations(report) : []) {
      const setting = report.setting ? ` (set ${report.setting})` : '';
      exceeded.push(
        `${report.tier} budget exceeded: ${report.phase ?? 'boot'} ${item.id ? `${item.id} ` : ''}${item.metric} ${item.value} > ${item.limit}${setting}`,
      );
    }
  }
  ctx.out('profile  tier  bundleBytes  bootBytes');
  for (const report of profiles) {
    ctx.out(`${report.profile}  ${report.tier}  ${report.bundleBytes}  ${report.bootBytes}`);
    if (report.tier !== budgetTier) continue;
    for (const item of report.exceeded) {
      const largest = item.largestFiles
        .map((file) => `${file.path}${file.ids?.length ? ` [${file.ids.join(', ')}]` : ''} (${file.bytes} bytes)`)
        .join(', ');
      exceeded.push(
        `${report.tier} budget exceeded: ${report.profile} ${item.metric} ${item.value} bytes (budget ${item.limit}, ${item.status}). Largest files: ${largest}`,
      );
    }
  }
  exceeded.forEach(ctx.err);
}
