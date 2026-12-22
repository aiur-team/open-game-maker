import type { CdnTarget } from './target.js';

const GB = 1_000_000_000;
/** Cloudflare's free plan, for all Workers of the account together. Past it nobody can sign in until midnight UTC. */
const WORKER_REQUESTS_A_DAY = 100_000;

/** Provider prices in USD. Defaults are zero: set them from the chosen provider's price page at setup. */
export type Pricing = { storagePerGbMonth: number; egressPerGb: number; freeStorageGb: number; minimumMonthly: number };

/** What the provider's usage API exposes, when it does. Unknown fields stay undefined and print as `n/a`. */
export type ProviderUsage = {
  egressBytes24h?: number;
  requests24h?: number;
  egressBytesMonth?: number;
  workerRequests24h?: number;
};

export type StorageReport = {
  at: string;
  storedBytes: number;
  objects: number;
  egressBytes24h?: number;
  requests24h?: number;
  workerRequests24h?: number;
  costMonthToDateUsd: number;
  capUsd?: number;
};

export async function storageReport(input: {
  target: CdnTarget;
  pricing: Pricing;
  usage?: ProviderUsage;
  capUsd?: number;
  now: Date;
}): Promise<StorageReport> {
  let storedBytes = 0;
  let objects = 0;
  for await (const { bytes } of input.target.list()) {
    storedBytes += bytes;
    objects += 1;
  }
  return {
    at: input.now.toISOString(),
    storedBytes,
    objects,
    egressBytes24h: input.usage?.egressBytes24h,
    requests24h: input.usage?.requests24h,
    workerRequests24h: input.usage?.workerRequests24h,
    costMonthToDateUsd: monthToDateCost(storedBytes, input.usage?.egressBytesMonth ?? 0, input.pricing, input.now),
    capUsd: input.capUsd,
  };
}

/** Storage accrues by the share of the month elapsed; the provider's monthly minimum applies from day one. */
export function monthToDateCost(storedBytes: number, egressBytesMonth: number, pricing: Pricing, now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const elapsed = (now.getTime() - start) / (end - start);
  const billableGb = Math.max(0, storedBytes / GB - pricing.freeStorageGb);
  const usage = billableGb * pricing.storagePerGbMonth * elapsed + (egressBytesMonth / GB) * pricing.egressPerGb;
  return Math.max(usage, pricing.minimumMonthly);
}

export function reportLines(report: StorageReport): string[] {
  const optional = (value: number | undefined, unit = '') => (value === undefined ? 'n/a' : `${value}${unit}`);
  const lines = [
    `CDN storage at=${report.at} stored=${(report.storedBytes / GB).toFixed(3)} GB objects=${report.objects} ` +
      `egress_24h=${optional(report.egressBytes24h, ' bytes')} requests_24h=${optional(report.requests24h)} ` +
      `cost_mtd=$${report.costMonthToDateUsd.toFixed(2)} worker_requests_24h=${optional(report.workerRequests24h)}`,
  ];
  if ((report.workerRequests24h ?? 0) >= WORKER_REQUESTS_A_DAY * 0.7) {
    lines.push(
      `HS_ATTENTION workers-limit: ${report.workerRequests24h} Worker requests in 24 hours; at ` +
        `${WORKER_REQUESTS_A_DAY} in a day nobody can sign in until midnight UTC`,
    );
  }
  if (report.capUsd !== undefined && report.costMonthToDateUsd > report.capUsd) {
    lines.push(
      `HS_ATTENTION cdn-budget: month-to-date cost $${report.costMonthToDateUsd.toFixed(2)} is over the ` +
        `$${report.capUsd.toFixed(2)} monthly cap`,
    );
  }
  return lines;
}
