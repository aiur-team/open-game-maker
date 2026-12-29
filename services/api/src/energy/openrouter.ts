import { safeMicro, usdToMicro } from '../budget/micro.js';
import { falPrice } from './fal-calls.js';
import type { ProviderReading } from './providers.js';

const money = (value: unknown): number | null => (falPrice(value) ? safeMicro(usdToMicro(value.toFixed(6))) : null);

// OpenRouter's `GET /api/v1/key` (#4035): the key's own spend and limit, in dollars. A key without a limit has a spend
// but no share, and an answer that names neither is no reading.
export function openRouterReading(body: unknown, observedAt: string): ProviderReading | null {
  const data = ((body as { data?: unknown } | null)?.data ?? {}) as Record<string, unknown>;
  const cap = money(data.limit);
  // A limit can reset, so what is used of it is what is no longer left; `usage` is the key's whole life. A key can
  // overspend a little, which leaves less than nothing.
  const left = typeof data.limit_remaining === 'number' ? money(Math.max(0, data.limit_remaining)) : null;
  const spent = cap !== null && left !== null ? Math.max(0, cap - left) : money(data.usage);
  if (spent === null) return null;
  return {
    id: 'openrouter',
    label: 'OpenRouter',
    provider: 'openrouter',
    kind: 'prepaid_balance',
    usedPercent: cap === null ? null : cap === 0 ? 100 : Math.min(100, Math.round((spent / cap) * 100)),
    resetsAt: null,
    observedAt,
    stale: false,
    basis: 'reported',
    spentMicroUsd: spent,
    capMicroUsd: cap,
  };
}

// The read is free. No key, a refusal or a timeout is no reading; the key is never logged or sent to the client.
export async function readOpenRouter(
  key: string | null,
  getJson: (url: string, headers: Record<string, string>) => Promise<unknown>,
): Promise<ProviderReading | null> {
  if (key === null) return null;
  const observedAt = new Date().toISOString();
  return getJson('https://openrouter.ai/api/v1/key', { authorization: `Bearer ${key}` }).then(
    (body) => openRouterReading(body, observedAt),
    () => null,
  );
}

// aiur's own OpenRouter figures win. The key's reading stands in where aiur has none: it is off, or never read it.
export function withOpenRouterKey(aiur: ProviderReading[], reading: ProviderReading | null): ProviderReading[] {
  const own = (row: ProviderReading) => row.provider === 'openrouter';
  if (!reading || aiur.some((row) => own(row) && row.basis !== 'unknown')) return aiur;
  return [...aiur.filter((row) => !own(row)), reading];
}
