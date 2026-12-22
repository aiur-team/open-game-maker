import { describe, expect, it } from 'vitest';

import { monthToDateCost, reportLines } from '../src/index.js';

const GB = 1_000_000_000;
const pricing = { storagePerGbMonth: 0.015, egressPerGb: 0, freeStorageGb: 10, minimumMonthly: 0 };

describe('month-to-date cost', () => {
  it('charges stored GB above the free tier by the share of the month elapsed', () => {
    // Halfway through a 30-day month: 30 GB stored, 20 GB billable at $0.015 = $0.30/month, $0.15 so far.
    expect(monthToDateCost(30 * GB, 0, pricing, new Date('2026-11-16T00:00:00Z'))).toBeCloseTo(0.15, 10);
    expect(monthToDateCost(5 * GB, 0, pricing, new Date('2026-11-16T00:00:00Z'))).toBe(0);
  });

  it('raises cdn-budget only when the cost is over the cap, not at it', () => {
    const report = { at: '2026-12-17T00:00:00.000Z', storedBytes: 0, objects: 0, costMonthToDateUsd: 5 };
    expect(reportLines({ ...report, capUsd: 5 })).toHaveLength(1);
    expect(reportLines({ ...report, capUsd: 4.99 }).at(-1)).toMatch(/^HS_ATTENTION cdn-budget: /u);
  });

  it('raises workers-limit at 70% of the free requests a day, before sign-in stops', () => {
    const report = { at: '2026-12-17T00:00:00.000Z', storedBytes: 0, objects: 0, costMonthToDateUsd: 0 };
    expect(reportLines(report)).toHaveLength(1);
    expect(reportLines({ ...report, workerRequests24h: 69_999 })).toHaveLength(1);
    expect(reportLines({ ...report, workerRequests24h: 70_000 }).at(-1)).toMatch(
      /^HS_ATTENTION workers-limit: 70000 /u,
    );
  });
});
