import { expect, it } from 'vitest';

import { accountWindows } from '../../src/energy/account-windows.js';
import { resourceMeters } from '../../src/energy/resource-meters.js';

it.each([
  { harness: 'codex', freshness: 'ledger', observedAt: null },
  { harness: 'claude', freshness: 'cached', observedAt: '2026-11-09T11:58:30.000Z' },
])('uses $harness $freshness windows for Minerals', async ({ harness, freshness, observedAt }) => {
  const now = new Date('2026-11-09T12:00:00.000Z');
  const resetsAt = '2026-11-09T15:00:00.000Z';
  const read = accountWindows(
    {
      aiur: { baseUrl: 'http://127.0.0.1:4000', token: 'test' },
      elevenLabsKey: () => null,
      falLedger: 'unused',
      falCapUsd: 9,
      fetcher: async () =>
        Response.json({
          contract: 'aiur.usage.accounts',
          contract_version: 1,
          observed_at: now.toISOString(),
          accounts: [
            {
              name: 'default',
              harness,
              freshness,
              age_ms: 90_000,
              observed_at: observedAt,
              weekly_percent: 38,
              weekly_resets_at: '2026-11-13T12:00:00.000Z',
              five_hour_percent: 67,
              five_hour_resets_at: resetsAt,
            },
          ],
        }),
    },
    60_000,
    1_500,
  );

  expect(resourceMeters(await read(now), now, 'UTC')).toMatchObject({
    minerals: { usedPercent: 67, period: '5-hour', resetsAt, basis: 'reported' },
    accountingWindow: { startsAt: '2026-11-09T10:00:00.000Z', resetsAt },
  });
});
