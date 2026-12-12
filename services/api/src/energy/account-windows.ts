import { UsageAccountsSchema } from '@ogm/aiur-client';

import type { ProviderReading, ProviderReadingsDeps } from './providers.js';

const iso = (value: unknown): string | null =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

// The capacity view omits window names. Aiur's account usage endpoint names both and carries their reset timestamps.
export function accountWindows(deps: ProviderReadingsDeps, ttl: number, timeout: number) {
  const source = deps.aiur;
  let cached: { at: number; value: Promise<ProviderReading[]> } | undefined;
  async function load(): Promise<ProviderReading[]> {
    if (!source) return [];
    try {
      const response = await (deps.fetcher ?? fetch)(`${source.baseUrl.replace(/\/$/u, '')}/api/v1/usage/accounts`, {
        headers: { authorization: `Bearer ${source.token}` },
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) return [];
      const result = UsageAccountsSchema.safeParse(await response.json());
      if (!result.success) return [];
      return result.data.accounts.flatMap((account) => {
        // Aiur labels still-current cached observations and single-account Codex ledger windows separately.
        const current = ['fresh', 'cached', 'ledger'].includes(account.freshness);
        if (!current || (account.harness !== 'claude' && account.harness !== 'codex')) return [];
        const windows = [
          { name: 'seven_day', minutes: 10_080, used: account.weekly_percent, resetsAt: iso(account.weekly_resets_at) },
          {
            name: 'five_hour',
            minutes: 300,
            used: account.five_hour_percent,
            resetsAt: iso(account.five_hour_resets_at),
          },
        ];
        return windows.flatMap(({ name, minutes, used, resetsAt }) =>
          typeof used === 'number' && used >= 0 && used <= 100
            ? [
                {
                  id: `${account.harness}:${account.name}:${name}`,
                  label: name,
                  provider: account.harness,
                  account: account.name,
                  kind: 'subscription_window',
                  durationMinutes: minutes,
                  basis: 'reported',
                  usedPercent: used,
                  resetsAt,
                  observedAt: iso(account.observed_at),
                  stale: false,
                  capMicroUsd: null,
                  spentMicroUsd: null,
                },
              ]
            : [],
        );
      });
    } catch {
      return [];
    }
  }
  return (now: Date): Promise<ProviderReading[]> => {
    if (cached && now.getTime() - cached.at < ttl) return cached.value;
    cached = { at: now.getTime(), value: load() };
    return cached.value;
  };
}
