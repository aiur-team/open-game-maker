import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { envFileValue } from './env-file.js';
import {
  FAL_CAP_USD,
  providerReadings,
  type ProviderReading,
  type ProviderReadings,
  type ProviderReadingsDeps,
} from './providers.js';

// The host's hourly usage watch (ops job `usage-watch.sh`) reads each Claude login and the Codex CLI's own rate
// limits and keeps the last good reading per account: `{ <account>: { provider, used, reset, at } }`.
// The ops job writes here on every host; size-capped env.ts has no room for one more name.
const USAGE_WATCH_STATE = join(homedir(), '.local', 'state', 'ogm', 'usage-watch.state.json');
const STALE_AFTER_MS = 2 * 60 * 60_000;
const LABELS = { claude: 'Claude', codex: 'Codex' } as const;
type Provider = keyof typeof LABELS;

type Entry = { account: string; provider: Provider; used: number | null; reset: string | null; at: string };

const isoOrNull = (value: unknown): string | null =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null;

function entries(body: unknown): Entry[] {
  if (typeof body !== 'object' || body === null) return [];
  return Object.entries(body).flatMap(([account, value]): Entry[] => {
    if (typeof value !== 'object' || value === null) return [];
    const { provider, used, reset, at } = value as Record<string, unknown>;
    const observed = isoOrNull(at);
    if ((provider !== 'claude' && provider !== 'codex') || observed === null) return [];
    const share = typeof used === 'number' && Number.isFinite(used) ? Math.min(100, Math.max(0, used)) : null;
    return [{ account, provider, used: share, reset: isoOrNull(reset), at: observed }];
  });
}

// Null when the file is missing or unreadable, so the caller can fall back to aiur. A reading
// older than two hours is stale: its share is unknown, its age kept.
export function usageWatchReadings(path: string, now: Date): ProviderReading[] | null {
  let body: unknown;
  try {
    body = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  const found = entries(body);
  if (found.length === 0) return null;
  return found.map(({ account, provider, used, reset, at }) => {
    const stale = now.getTime() - Date.parse(at) > STALE_AFTER_MS;
    const known = !stale && used !== null;
    const several = found.filter((entry) => entry.provider === provider).length > 1;
    return {
      id: `${provider}:${account}`,
      label: several ? `${LABELS[provider]} ${account}` : LABELS[provider],
      provider,
      kind: 'subscription_window',
      usedPercent: known ? used : null,
      resetsAt: reset,
      observedAt: at,
      stale,
      basis: known ? 'reported' : 'unknown',
      spentMicroUsd: null,
      capMicroUsd: null,
      account,
    };
  });
}

export type HostReadingsDeps = Omit<ProviderReadingsDeps, 'elevenLabsKey' | 'openRouterKey' | 'falCapUsd'> & {
  usageWatch?: string;
  voiceEnvFile: string;
  openRouterEnvFile: string;
};

// The API's provider readings. While the usage watch has readings, Codex and Claude come from it and aiur is never
// asked (#3433); without them the aiur path stays as it was.
export function hostProviderReadings(deps: HostReadingsDeps): ProviderReadings {
  const usageWatch = deps.usageWatch ?? USAGE_WATCH_STATE;
  const base = {
    ...deps,
    elevenLabsKey: () => envFileValue(deps.voiceEnvFile, 'ELEVENLABS_API_KEY'),
    openRouterKey: () => envFileValue(deps.openRouterEnvFile, 'OPENROUTER_API_KEY'),
    falCapUsd: FAL_CAP_USD,
  };
  const aiur = providerReadings(base);
  const local = providerReadings({ ...base, aiur: null, capacityFetcher: async () => null });
  const snapshot: NonNullable<ProviderReadings['snapshot']> = async (now, options) => {
    const coding = usageWatchReadings(usageWatch, now);
    if (!coding) return aiur.snapshot!(now, options);
    const rest = await local.read(now, options);
    // Drop aiur's unknown row only for a provider the watch covers; an uncovered one stays unknown.
    const covered = new Set(coding.map(({ provider }) => provider));
    return { readings: [...coding, ...rest.filter(({ id }) => !covered.has(id))], capacity: null };
  };
  return {
    read: async (now, options) => (await snapshot(now, options)).readings,
    capacity: async (now) => (usageWatchReadings(usageWatch, now) ? null : aiur.capacity!(now)),
    snapshot,
  };
}
