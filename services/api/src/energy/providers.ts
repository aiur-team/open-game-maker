import { readFileSync } from 'node:fs';

import type { EnergyBasis, EnergyResource } from '@ogm/contracts';
import { CapacityViewSchema, type CapacityView } from '@ogm/aiur-client';

import { safeMicro, usdToMicro } from '../budget/micro.js';
import { accountWindows } from './account-windows.js';

// One provider reading (#1217). A share is null whenever it is unknown or stale: never 0, never 100.
export type ProviderReading = {
  id: string;
  label: string;
  provider: string;
  kind: EnergyResource['kind'];
  usedPercent: number | null;
  resetsAt: string | null;
  observedAt: string | null;
  stale: boolean;
  basis: EnergyBasis;
  // Money, for admins only; null where the provider reports none.
  spentMicroUsd: number | null;
  capMicroUsd: number | null;
  // Capacity may project through a reset. Resources shows the observed amount.
  reportedUsedPercent?: number | null;
  reportedResetsAt?: string | null;
  durationMinutes?: number;
  falCalls?: FalCall[];
  // The player-facing service this reading stands for, if any.
  service?: 'voice';
  // A quota's raw count, for admins (ElevenLabs characters).
  amount?: { unit: 'characters'; used: number; limit: number };
  account?: string | null;
  reason?: string | null;
  detail?: string | null;
  capacityState?: EnergyResource['state'];
  openHolds?: number;
  reservePercent?: number | null;
  projectedPercent?: number | null;
  capacityFreshness?: string;
  capacityAgeMs?: number | null;
};

export interface ProviderReadings {
  read(now: Date, options?: { fresh?: boolean }): Promise<ProviderReading[]>;
  capacity?(now: Date): Promise<CapacityView | null>;
  snapshot?(
    now: Date,
    options?: { fresh?: boolean },
  ): Promise<{ readings: ProviderReading[]; capacity: CapacityView | null }>;
  accountWindows?(now: Date): Promise<ProviderReading[]>;
}

export type ProviderReadingsDeps = {
  aiur: { baseUrl: string; token: string } | null;
  capacityFetcher?: (now: Date) => Promise<CapacityView | null>;
  // Read when a refresh runs, so a rotated key is picked up; null when there is none.
  elevenLabsKey: () => string | null;
  falLedger: string;
  falCapUsd: number;
  fetcher?: typeof fetch;
  ttlMs?: number;
  timeoutMs?: number;
};

const AIUR_PROVIDERS = [
  { provider: 'codex', label: 'Codex' },
  { provider: 'claude', label: 'Claude' },
  { provider: 'openrouter', label: 'OpenRouter' },
] as const;

// fal3d.py's default stop (OGM_FAL_STOP_USD), used when the ledger doesn't record its own.
export const FAL_CAP_USD = 9;
const TTL_MS = 60_000;
const MAX_CAPACITY_READING_AGE_MS = 120_000;
// `/energy` waits at most this long for a provider before treating it as unknown.
const TIMEOUT_MS = 1_500;

export function providerReadingIsStale(reading: ProviderReading, now: Date): boolean {
  return (
    reading.stale ||
    (reading.capacityFreshness !== undefined &&
      reading.observedAt !== null &&
      now.getTime() - Date.parse(reading.observedAt) > MAX_CAPACITY_READING_AGE_MS)
  );
}

// Reads every source at most once per TTL; concurrent callers share one refresh.
export function providerReadings(deps: ProviderReadingsDeps): ProviderReadings {
  const ttl = deps.ttlMs ?? TTL_MS;
  let cached: { at: number; snapshot: Promise<{ readings: ProviderReading[]; capacity: CapacityView | null }> } | null =
    null;
  let capacityCached: { at: number; view: Promise<CapacityView | null> } | null = null;
  const getCapacity = (now: Date, fresh = false) => {
    if (!fresh && capacityCached && now.getTime() - capacityCached.at < ttl) return capacityCached.view;
    capacityCached = { at: now.getTime(), view: readCapacity(deps, now) };
    return capacityCached.view;
  };
  const snapshot = (now: Date, options?: { fresh?: boolean }) => {
    if (!options?.fresh && cached && now.getTime() - cached.at < ttl) return cached.snapshot;
    const capacity = getCapacity(now, options?.fresh);
    const result = Promise.all([readAll(deps, now, capacity), capacity]).then(([readings, view]) => ({
      readings,
      capacity: view,
    }));
    cached = { at: now.getTime(), snapshot: result };
    return result;
  };
  return {
    read: async (now, options) => (await snapshot(now, options)).readings,
    capacity: getCapacity,
    snapshot,
    accountWindows: accountWindows(deps, ttl, deps.timeoutMs ?? TIMEOUT_MS),
  };
}

async function readCapacity(deps: ProviderReadingsDeps, now: Date): Promise<CapacityView | null> {
  if (deps.capacityFetcher) return deps.capacityFetcher(now).catch(() => null);
  if (deps.aiur === null) return null;
  const fetcher = deps.fetcher ?? fetch;
  try {
    const response = await fetcher(`${deps.aiur.baseUrl.replace(/\/$/, '')}/api/v1/capacity`, {
      headers: { authorization: `Bearer ${deps.aiur.token}` },
      signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return capacityView(body);
  } catch {
    return null;
  }
}

async function readAll(
  deps: ProviderReadingsDeps,
  now: Date,
  capacityResult: Promise<CapacityView | null>,
): Promise<ProviderReading[]> {
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const getJson = async (url: string, headers: Record<string, string>): Promise<unknown> => {
    const response = await fetcher(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };
  const [capacity, elevenLabs] = await Promise.all([capacityResult, readElevenLabs(deps.elevenLabsKey(), getJson)]);
  // Once capacity is available, it is authoritative for the coding sources. Preserve the old raw-meter path only
  // while the aiur deployment has not yet rolled out the capacity endpoint.
  let aiur: ProviderReading[];
  if (capacity) {
    aiur = aiurCapacityReadings(capacity);
  } else {
    aiur = (
      await Promise.all(
        AIUR_PROVIDERS.map(({ provider, label }) =>
          deps.aiur === null
            ? Promise.resolve([unknownAiur(provider, label)])
            : getJson(`${deps.aiur.baseUrl.replace(/\/$/, '')}/api/v1/usage/${provider}`, {
                authorization: `Bearer ${deps.aiur.token}`,
              }).then(
                (body) => aiurReadings(provider, label, body),
                () => [unknownAiur(provider, label)],
              ),
        ),
      )
    ).flat();
  }
  return [...aiur, falReading(deps.falLedger, deps.falCapUsd, now), elevenLabs];
}

const unknownReading = (fields: Pick<ProviderReading, 'id' | 'label' | 'provider' | 'kind'>): ProviderReading => ({
  ...fields,
  usedPercent: null,
  resetsAt: null,
  observedAt: null,
  stale: false,
  basis: 'unknown',
  spentMicroUsd: null,
  capMicroUsd: null,
});

function unknownAiur(provider: string, label: string): ProviderReading {
  return unknownReading({ id: provider, label, provider, kind: 'subscription_window' });
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const iso = (value: unknown): string | null => {
  const text = str(value);
  return text !== null && !Number.isNaN(Date.parse(text)) ? new Date(text).toISOString() : null;
};
const percent = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;

// `aiur.usage` v1: one reading per rate-limit window. A window that isn't fresh is unknown, with its age kept.
export function aiurReadings(provider: string, label: string, body: unknown): ProviderReading[] {
  if (!isObject(body) || body.contract !== 'aiur.usage' || !isObject(body.provider)) {
    return [unknownAiur(provider, label)];
  }
  const record = body.provider;
  const windows = isObject(record.fields) && isObject(record.fields.windows) ? record.fields.windows : {};
  const limits = Object.entries(windows).filter(
    (entry): entry is [string, Json] => isObject(entry[1]) && entry[1].kind === 'rate_limit',
  );
  if (limits.length === 0) return [unknownAiur(provider, label)];
  return limits.map(([key, window]) => {
    const freshness = str(window.freshness) ?? str(record.freshness);
    const used = percent(window.used_percent);
    const observedAt = iso(window.observed_at) ?? iso(record.observed_at);
    const fresh = freshness === 'fresh';
    const known = fresh && used !== null;
    const duration = window.duration_minutes;
    return {
      id: `${provider}:${key}`,
      label: limits.length === 1 ? label : `${label} ${str(window.name) ?? key}`,
      provider,
      kind: 'subscription_window',
      usedPercent: known ? used : null,
      resetsAt: iso(window.resets_at),
      ...(typeof duration === 'number' && Number.isSafeInteger(duration) && duration > 0 && duration <= 31 * 24 * 60
        ? { durationMinutes: duration }
        : {}),
      observedAt,
      stale: !fresh && observedAt !== null,
      basis: known ? 'reported' : 'unknown',
      spentMicroUsd: null,
      capMicroUsd: null,
    };
  });
}

const CAPACITY_STATES: Record<string, EnergyResource['state']> = {
  available: 'available',
  last_resort: 'last_resort',
  reserved: 'reserved',
  limited: 'limited',
  held: 'held',
  exhausted: 'exhausted',
  unknown: 'unknown',
};

function capacityView(body: unknown): CapacityView | null {
  const result = CapacityViewSchema.safeParse(body);
  return result.success ? result.data : null;
}

const dollarsToMicro = (value: number | null): number | null => {
  if (value === null || !Number.isFinite(value) || value < 0 || value >= MAX_USD) return null;
  return safeMicro(usdToMicro(value.toFixed(6)));
};

function capacityReading(
  fields: Omit<
    ProviderReading,
    'usedPercent' | 'resetsAt' | 'observedAt' | 'stale' | 'basis' | 'spentMicroUsd' | 'capMicroUsd'
  > & {
    usedPercent: number | null;
    resetsAt?: string | null;
    observedAt?: string | null;
    freshness?: string;
    ageMs?: number | null;
    spentMicroUsd?: number | null;
    capMicroUsd?: number | null;
  },
): ProviderReading {
  const {
    freshness,
    ageMs,
    resetsAt = null,
    observedAt = null,
    spentMicroUsd = null,
    capMicroUsd = null,
    ...rest
  } = fields;
  const known = freshness === 'fresh' || freshness === 'partial';
  return {
    ...rest,
    resetsAt,
    observedAt,
    stale: freshness === 'stale' || (ageMs !== null && ageMs !== undefined && ageMs > MAX_CAPACITY_READING_AGE_MS),
    basis: known || (fields.kind === 'cap' && capMicroUsd !== null) ? 'reported' : 'unknown',
    spentMicroUsd,
    capMicroUsd,
    capacityFreshness: freshness,
    capacityAgeMs: ageMs ?? null,
  };
}

// One reading per account plus one prepaid balance and each configured USD limit. Unknown amounts stay null.
export function aiurCapacityReadings(view: CapacityView): ProviderReading[] {
  const readings: ProviderReading[] = [];
  for (const source of view.sources) {
    const provider = source.backend;
    const service = source.serves.includes('voice') ? 'voice' : undefined;
    const fallbackFreshness =
      source.accounts[0]?.freshness ?? source.balance?.freshness ?? source.limits[0]?.freshness ?? 'unknown';
    const fallbackObservedAt =
      source.accounts[0]?.observed_at ?? source.balance?.observed_at ?? source.limits[0]?.observed_at ?? null;
    const sourceReading = capacityReading({
      id: `${provider}:state`,
      label: provider,
      provider,
      kind: 'subscription_window',
      usedPercent: null,
      observedAt: iso(fallbackObservedAt),
      freshness: fallbackFreshness,
      reason: source.reason,
      detail: source.detail,
      capacityState: CAPACITY_STATES[source.state] ?? 'unknown',
      capacityFreshness: fallbackFreshness,
    });
    if (source.accounts.length === 0 && !source.balance) readings.push(sourceReading);
    for (const account of source.accounts) {
      const remaining = account.projected_percent ?? account.remaining_percent;
      const resetsAt = iso(account.resets_at);
      readings.push(
        capacityReading({
          id: `${provider}:${account.account}`,
          label: source.accounts.length > 1 ? `${provider} ${account.account}` : provider,
          provider,
          kind: source.billing === 'subscription' ? 'subscription_window' : 'metered_spend',
          usedPercent: remaining === null ? null : 100 - remaining,
          reportedUsedPercent: account.remaining_percent === null ? null : 100 - account.remaining_percent,
          // Capacity's planning fields replace the observed reset with one that may be for a different window.
          reportedResetsAt: 'hours_to_reset' in account ? null : resetsAt,
          resetsAt,
          observedAt: iso(account.observed_at),
          freshness: account.freshness,
          ageMs: account.age_ms,
          reason: source.reason,
          detail: source.detail,
          capacityState: CAPACITY_STATES[source.state] ?? 'unknown',
          openHolds: account.open_holds,
          reservePercent: account.reserve_percent,
          projectedPercent: account.projected_percent,
          account: account.account,
          capacityFreshness: account.freshness,
          ...(service ? { service } : {}),
        }),
      );
    }
    if (source.balance) {
      const remaining = source.balance.remaining_usd;
      readings.push(
        capacityReading({
          id: `${provider}:balance`,
          label: `${provider} balance`,
          provider,
          kind: 'prepaid_balance',
          usedPercent: null,
          observedAt: iso(source.balance.observed_at),
          freshness: source.balance.freshness,
          ageMs: source.balance.age_ms,
          spentMicroUsd: null,
          capMicroUsd: dollarsToMicro(remaining),
          reason: source.reason,
          detail: source.detail,
          capacityState: CAPACITY_STATES[source.state] ?? 'unknown',
          capacityFreshness: source.balance.freshness,
        }),
      );
    }
    for (const limit of source.limits) {
      readings.push(
        capacityReading({
          id: `${provider}/limit/${limit.period}`,
          label: `${provider} ${limit.period} limit`,
          provider,
          kind: 'cap',
          usedPercent: limitPercent(limit.limit_usd, limit.spent_usd),
          observedAt: iso(limit.observed_at),
          freshness: limit.freshness,
          ageMs: limit.age_ms,
          spentMicroUsd: dollarsToMicro(limit.spent_usd),
          capMicroUsd: dollarsToMicro(limit.limit_usd),
          reason: limit.reached === true ? 'exhausted' : source.reason,
          detail: source.detail,
          capacityState: limit.reached === true ? 'exhausted' : (CAPACITY_STATES[source.state] ?? 'unknown'),
          capacityFreshness: limit.freshness,
          ...(source.serves.includes('voice') ? { service: 'voice' as const } : {}),
        }),
      );
    }
  }
  for (const limit of view.limits) {
    readings.push(
      capacityReading({
        id: `aiur/limit/${limit.period}`,
        label: `aiur ${limit.period} limit`,
        provider: 'aiur',
        kind: 'cap',
        usedPercent: limitPercent(limit.limit_usd, limit.spent_usd),
        observedAt: iso(limit.observed_at),
        freshness: limit.freshness,
        ageMs: limit.age_ms,
        spentMicroUsd: dollarsToMicro(limit.spent_usd),
        capMicroUsd: dollarsToMicro(limit.limit_usd),
        reason: limit.reached === true ? 'exhausted' : null,
        capacityState: limit.reached === true ? 'exhausted' : 'available',
        capacityFreshness: limit.freshness,
      }),
    );
  }
  return readings;
}

function limitPercent(limit: number | null, spent: number | null): number | null {
  if (limit === null || spent === null) return null;
  if (limit === 0) return spent === 0 ? 0 : 100;
  return Math.min(100, (spent / limit) * 100);
}

export async function readAiurCapacity(readings: ProviderReadings | null, now: Date): Promise<CapacityView | null> {
  return readings?.capacity ? ((await readings.capacity(now)) ?? null) : null;
}

// Anything this large is not a fal price; it reads as unknown rather than overflowing the micro-dollar range.
const MAX_USD = 1_000_000;

export type FalCall = { endpoint: string | null; usd: number; jobId: string | null; bookedDate: string | null };

function falCall(value: unknown): FalCall | null {
  if (!isObject(value) || !falPrice(value.usd)) return null;
  return {
    endpoint:
      typeof value.endpoint === 'string' && /^[a-z0-9][a-z0-9/_\-.]{0,180}$/iu.test(value.endpoint)
        ? value.endpoint
        : null,
    usd: value.usd,
    jobId: typeof value.job_id === 'string' && /^j_[a-f0-9-]{36}$/u.test(value.job_id) ? value.job_id : null,
    // The ledger writes local wall time. Preserve its calendar day without inventing a time zone.
    bookedDate: typeof value.when === 'string' ? (/^\d{4}-\d{2}-\d{2}(?=T)/u.exec(value.when)?.[0] ?? null) : null,
  };
}

const falPrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < MAX_USD;

// fal3d.py books each call at its listed price before sending it, so the total is an estimate. No ledger file
// means nothing has been booked yet: 0 of the cap, not unknown.
export function falReading(path: string, defaultCapUsd: number, now: Date): ProviderReading {
  const base = { id: 'fal', label: 'fal', provider: 'fal', kind: 'metered_spend' as const };
  let ledger: unknown;
  try {
    ledger = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return unknownReading(base);
    ledger = { calls: [] };
  }
  if (!isObject(ledger) || !Array.isArray(ledger.calls)) return unknownReading(base);
  const calls = ledger.calls.map(falCall);
  if (!calls.every((call) => call !== null)) return unknownReading(base);
  const capUsd = falPrice(ledger.stop_usd) && ledger.stop_usd > 0 ? ledger.stop_usd : defaultCapUsd;
  const total = calls.reduce((sum, call) => sum + call.usd, 0);
  if (!falPrice(total)) return unknownReading(base);
  const spent = safeMicro(usdToMicro(total.toFixed(6)));
  const cap = safeMicro(usdToMicro(capUsd.toFixed(6)));
  if (cap <= 0) return unknownReading(base);
  return {
    ...base,
    usedPercent: Math.min(100, Math.round((spent / cap) * 100)),
    resetsAt: null,
    observedAt: now.toISOString(),
    stale: false,
    basis: 'estimate',
    spentMicroUsd: spent,
    capMicroUsd: cap,
    falCalls: calls,
  };
}

// `GET /v1/user/subscription` is a free read. No key, a refusal or a timeout leaves voice unknown.
async function readElevenLabs(
  key: string | null,
  getJson: (url: string, headers: Record<string, string>) => Promise<unknown>,
): Promise<ProviderReading> {
  const base = { id: 'elevenlabs', label: 'ElevenLabs', provider: 'elevenlabs', kind: 'quota' as const };
  if (key === null) return { ...unknownReading(base), service: 'voice' };
  const observedAt = new Date().toISOString();
  return getJson('https://api.elevenlabs.io/v1/user/subscription', { 'xi-api-key': key }).then(
    (body) => ({ ...elevenLabsReading(body, observedAt), service: 'voice' as const }),
    () => ({ ...unknownReading(base), service: 'voice' as const }),
  );
}

export function elevenLabsReading(body: unknown, observedAt: string): ProviderReading {
  const base = { id: 'elevenlabs', label: 'ElevenLabs', provider: 'elevenlabs', kind: 'quota' as const };
  if (!isObject(body)) return unknownReading(base);
  const { character_count: used, character_limit: limit, next_character_count_reset_unix: reset } = body;
  if (typeof used !== 'number' || typeof limit !== 'number' || limit <= 0 || used < 0) return unknownReading(base);
  return {
    ...base,
    usedPercent: Math.min(100, Math.round((used / limit) * 100)),
    resetsAt: typeof reset === 'number' ? new Date(reset * 1000).toISOString() : null,
    observedAt,
    stale: false,
    basis: 'reported',
    spentMicroUsd: null,
    capMicroUsd: null,
    amount: { unit: 'characters', used, limit },
  };
}

// The voice host's ElevenLabs key, read from its env file without sourcing it; never logged or sent to the client.
export function envFileValue(file: string, name: string): string | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^(?:export\s+)?([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match?.[1] === name) return match[2]!.replace(/^(["'])(.*)\1$/, '$2').trim() || null;
  }
  return null;
}
