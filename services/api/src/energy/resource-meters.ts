import type { ResourceCodingSource, ResourceMeter } from '@ogm/contracts';

import { weekWindow } from '../budget/week.js';
import { providerReadingIsStale, type ProviderReading } from './providers.js';
import { readingResourceId } from './resources.js';

const HOUR = 3_600_000;
const CODING_PROVIDERS = new Set(['claude', 'codex']);

function period(reading: ProviderReading): { name: string; ms: number | null } | null {
  if (reading.durationMinutes !== undefined) {
    const minutes = reading.durationMinutes;
    const ms = minutes * 60_000;
    if (ms === 7 * 24 * HOUR) return { name: 'Weekly', ms };
    if (ms === 24 * HOUR) return { name: 'Daily', ms };
    if (minutes % 60 === 0) return { name: `${minutes / 60}-hour`, ms };
    return { name: `${minutes}-minute`, ms };
  }
  // Account aliases in the capacity response do not describe the allocation period.
  const value = reading.account ? '' : `${reading.id} ${reading.label}`.toLowerCase();
  if (/five[_ -]hours?|5[_ -]?h\b/u.test(value)) return { name: '5-hour', ms: 5 * HOUR };
  if (/seven[_ -]days?|week(?:ly)?|7[_ -]?d\b/u.test(value)) return { name: 'Weekly', ms: 7 * 24 * HOUR };
  if (/daily|one[_ -]day|24[_ -]?h\b/u.test(value)) return { name: 'Daily', ms: 24 * HOUR };
  if (/month(?:ly)?/u.test(value)) return { name: 'Monthly', ms: null };
  return reading.resetsAt ? { name: 'Provider window', ms: null } : null;
}

const unknown: ResourceMeter = { usedPercent: null, resetsAt: null, period: null, basis: 'unknown' };

function codingSourceId(reading: ProviderReading): string {
  return readingResourceId({ ...reading, id: `${reading.provider}:${reading.account}` });
}

function codingWindows(readings: ProviderReading[], now: Date) {
  const candidates = readings
    .filter((reading) => CODING_PROVIDERS.has(reading.provider) && reading.kind === 'subscription_window')
    .map((source) => {
      const reported = source.reportedUsedPercent;
      const reading = source.reportedResetsAt === undefined ? source : { ...source, resetsAt: source.reportedResetsAt };
      return { reading, used: reported === undefined ? source.usedPercent : reported, period: period(reading) };
    });
  const windows = candidates
    .flatMap(({ reading, used, period }) =>
      used !== null &&
      !providerReadingIsStale(reading, now) &&
      reading.basis !== 'unknown' &&
      (reading.resetsAt === null || Date.parse(reading.resetsAt) > now.getTime())
        ? [{ reading, used, period }]
        : [],
    )
    .sort(
      (a, b) =>
        b.used - a.used ||
        Number(b.reading.resetsAt !== null) - Number(a.reading.resetsAt !== null) ||
        Number(Boolean(b.period?.ms)) - Number(Boolean(a.period?.ms)),
    );
  const namedByAccount = new Map<string, (typeof windows)[number]>();
  for (const window of windows) {
    const { reading } = window;
    if (!reading.account || reading.durationMinutes === undefined) continue;
    const id = codingSourceId(reading);
    if (!namedByAccount.has(id)) namedByAccount.set(id, window);
  }
  return { windows, namedByAccount };
}

type CodingWindow = ReturnType<typeof codingWindows>['windows'][number];

// Keep usage and reset together when a matching observation supplies both.
function withObservedReset(window: CodingWindow, windows: CodingWindow[]): CodingWindow {
  if (!window.reading.account || window.reading.resetsAt !== null) return window;
  const id = codingSourceId(window.reading);
  const displayedUsed = Math.round(window.used);
  return (
    windows.find(
      ({ reading, used }) =>
        reading.account &&
        reading.resetsAt !== null &&
        codingSourceId(reading) === id &&
        Math.round(used) === displayedUsed,
    ) ?? window
  );
}

export function resourceCodingSources(readings: ProviderReading[], now: Date): ResourceCodingSource[] {
  const sources = new Map<string, ResourceCodingSource & { provider: string; account: string }>();
  const counts = new Map<string, number>();
  const { windows, namedByAccount } = codingWindows(readings, now);
  for (const candidate of [...namedByAccount.values(), ...windows]) {
    const { account, provider } = candidate.reading;
    if (!account) continue;
    const id = codingSourceId(candidate.reading);
    if (sources.has(id)) continue;
    const window = withObservedReset(candidate, windows);
    const { resetsAt, basis } = window.reading;
    const label = provider === 'codex' ? 'Codex' : 'Claude';
    const source = { id, label, usedPercent: window.used, resetsAt, period: window.period?.name ?? null, basis };
    sources.set(id, { ...source, provider, account });
    counts.set(provider, (counts.get(provider) ?? 0) + 1);
  }
  return [...sources.values()].map(({ provider, account, ...source }) => ({
    ...source,
    label: (counts.get(provider) ?? 0) > 1 ? `${source.label} · ${account}` : source.label,
  }));
}

export function resourceMeters(readings: ProviderReading[], now: Date, zone: string) {
  const { windows, namedByAccount } = codingWindows(readings, now);
  const candidate = windows.find(({ reading, used }) => {
    if (!reading.account || reading.durationMinutes !== undefined) return true;
    const named = namedByAccount.get(codingSourceId(reading));
    // Prefer the named reset when both sources agree to the displayed precision.
    return !named || Math.round(used) > Math.round(named.used);
  });
  const mineral = candidate && withObservedReset(candidate, windows);
  const knownPeriod = mineral?.period ?? null;
  const resetsAt = mineral?.reading.resetsAt ?? null;
  const start = resetsAt && knownPeriod?.ms ? Date.parse(resetsAt) - knownPeriod.ms : null;
  const accountingWindow =
    start !== null && start <= now.getTime() && resetsAt
      ? { startsAt: new Date(start).toISOString(), resetsAt }
      : weekWindow(now, zone);
  const gas = readings.find(({ id }) => id === 'fal');
  return {
    minerals: mineral
      ? { usedPercent: mineral.used, resetsAt, period: knownPeriod?.name ?? null, basis: mineral.reading.basis }
      : unknown,
    gas:
      gas && !gas.stale
        ? { usedPercent: gas.usedPercent, resetsAt: gas.resetsAt, period: 'No scheduled reset', basis: gas.basis }
        : unknown,
    accountingWindow,
    falCalls: gas && !gas.stale && gas.basis !== 'unknown' ? gas.falCalls : undefined,
  };
}
