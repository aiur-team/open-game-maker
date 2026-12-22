import {
  ENERGY_BINDING_SOURCE_PREFIX,
  type EnergyAdminView,
  type EnergyLevel,
  type EnergyPreference,
  type EnergyView,
  type EnergyWindowName,
} from '@ogm/contracts';

import { bindingConstraint, readingResourceId, subscriptionEstimates } from './resources.js';
import type { ProviderReading } from './providers.js';
import type { EnergySnapshot } from './source.js';

const WINDOWS: readonly EnergyWindowName[] = ['day', 'week', 'month'];
const SERVICES = ['voice', 'images'] as const;
// Below this share left in the tightest known limit, Energy is Limited.
const LIMITED_BELOW = 0.25;
const MAX_READING_AGE_MS = 120_000;

function exactUsedPercent(used: number | null, limit: number | null): number | null {
  if (used === null || limit === null) return null;
  if (limit === 0) return 100;
  return Math.min(100, (used / limit) * 100);
}

function readingPercent(reading: ProviderReading): number | null {
  if (reading.provider === 'fal') {
    return exactUsedPercent(reading.spentMicroUsd, reading.capMicroUsd) ?? reading.usedPercent;
  }
  if (reading.provider === 'elevenlabs' && reading.amount) {
    return exactUsedPercent(reading.amount.used, reading.amount.limit);
  }
  return reading.usedPercent;
}

type RingBinding = { id: string; resetsAt: string | null };
type RingCandidate = { left: number; binding: RingBinding | null };

function currentReading(
  reading: { freshness: string; age_ms: number | null; observed_at: string | null },
  asOf: Date,
): boolean {
  if (
    (reading.freshness !== 'fresh' && reading.freshness !== 'partial') ||
    reading.age_ms === null ||
    reading.observed_at === null
  )
    return false;
  const observed = Date.parse(reading.observed_at);
  return Number.isFinite(observed) && Math.max(reading.age_ms, asOf.getTime() - observed) <= MAX_READING_AGE_MS;
}

export function energyCapacityCurrent(snapshot: EnergySnapshot): boolean {
  const energy = snapshot.capacity?.energy;
  return (
    !!energy &&
    energy.state !== 'unknown' &&
    (energy.state === 'exhausted' || energy.level !== null) &&
    currentReading(energy, snapshot.asOf)
  );
}

function ringFromCandidates(candidates: RingCandidate[]): { level: EnergyLevel; binding: RingBinding | null } {
  if (candidates.length === 0) return { level: 'unknown', binding: null };
  const tightest = candidates.reduce((a, b) => (a.left <= b.left ? a : b));
  if (tightest.left <= 0) return { level: 'critical', binding: tightest.binding };
  return { level: tightest.left < LIMITED_BELOW ? 'limited' : 'healthy', binding: tightest.binding };
}

// aiur names the source, not necessarily an account. Only quote an account when it can be identified unambiguously.
function capacityBinding(snapshot: EnergySnapshot): RingBinding | null {
  const capacity = snapshot.capacity;
  if (!capacity) return null;
  const source = capacity.energy.binding_source
    ? capacity.sources.find(({ backend }) => backend === capacity.energy.binding_source)
    : capacity.energy.state === 'exhausted' &&
        capacity.sources.length === 1 &&
        capacity.sources[0]?.reason === 'reserve'
      ? capacity.sources[0]
      : undefined;
  if (!source) return null;
  const target = capacity.energy.level === null ? null : capacity.energy.level * 100;
  const matching = source.accounts.filter((account) => {
    const remaining = account.projected_percent;
    const headroom = remaining === null ? null : Math.max(0, remaining - (account.reserve_percent ?? 0));
    return (
      currentReading(account, snapshot.asOf) &&
      headroom !== null &&
      (!capacity.energy.binding_source && capacity.energy.state === 'exhausted'
        ? source.accounts.length === 1 && headroom === 0
        : target !== null && Math.abs(headroom - target) < 0.001)
    );
  });
  if (matching.length === 1) {
    const resource = snapshot.resources.find(({ id }) => id === `${source.backend}/${matching[0]!.account}`);
    return resource?.freshness === 'fresh' ? { id: resource.id, resetsAt: resource.resetsAt } : null;
  }
  return null;
}

// Keep the reason and level together so the agent never cites a resource that did not decide the ring.
function ring(snapshot: EnergySnapshot): { level: EnergyLevel; binding: RingBinding | null } {
  if (snapshot.capacity) {
    const energy = snapshot.capacity.energy;
    const capacityFresh = energyCapacityCurrent(snapshot);
    const capacityLevel = capacityFresh ? energy.level : null;
    const capacityLeft = capacityLevel === null ? null : Math.min(1, Math.max(0, capacityLevel));
    const candidates: RingCandidate[] = snapshot.resources
      .filter(({ id }) => /^instance\/(day|week|month)$/.test(id))
      .flatMap((resource) =>
        resource.left === null || resource.limit === null
          ? []
          : [
              {
                left: resource.limit === 0 ? 0 : resource.left / resource.limit,
                binding: { id: resource.id, resetsAt: resource.resetsAt },
              },
            ],
      );
    if (capacityFresh && energy.state === 'exhausted') {
      return { level: 'critical', binding: capacityBinding(snapshot) };
    }
    if (capacityLeft === null) {
      const instance = ringFromCandidates(candidates);
      return instance.level === 'limited' || instance.level === 'critical'
        ? instance
        : { level: 'unknown', binding: null };
    }
    candidates.push({ left: capacityLeft, binding: capacityBinding(snapshot) });
    return ringFromCandidates(candidates);
  }
  const candidates = snapshot.readings
    .filter(({ id, stale, basis }) => (/^(claude|codex):/.test(id) || id === 'fal') && !stale && basis !== 'unknown')
    .flatMap((reading) => {
      const share = readingPercent(reading);
      return share === null
        ? []
        : [
            {
              left: 1 - share / 100,
              binding: { id: readingResourceId(reading), resetsAt: reading.resetsAt },
            },
          ];
    });
  const result = ringFromCandidates(candidates);
  const knownCoding = snapshot.readings.some(
    (reading) =>
      /^(claude|codex):/.test(reading.id) &&
      !reading.stale &&
      reading.basis !== 'unknown' &&
      readingPercent(reading) !== null,
  );
  return !knownCoding && result.level === 'healthy' ? { level: 'unknown', binding: null } : result;
}

export function energyLevel(snapshot: EnergySnapshot): EnergyLevel {
  return ring(snapshot).level;
}

// Players see which provider a reading is from, never which host login: `claude:kim` is `claude:1` to them.
export function withoutLogins(snapshot: EnergySnapshot): EnergySnapshot {
  const seen = new Map<string, number>();
  const readings = snapshot.readings.map((reading) => {
    const { provider, account, label } = reading;
    if (!account) return reading;
    const n = (seen.get(provider) ?? 0) + 1;
    seen.set(provider, n);
    return {
      ...reading,
      id: `${provider}:${n}`,
      label: label.endsWith(` ${account}`) ? `${label.slice(0, -account.length)}${n}` : label,
    };
  });
  return { ...snapshot, readings };
}

export function playerView(snapshot: EnergySnapshot, preference: EnergyPreference): EnergyView {
  return {
    level: energyLevel(snapshot),
    preference,
    windows: WINDOWS.map((window) => {
      const share = exactUsedPercent(snapshot.usage[window], snapshot.limits[window]);
      return { window, usedPercent: share === null ? null : Math.round(share), resetsAt: snapshot.resetsAt[window] };
    }),
    // Both the service cap and provider allowance must fit; unknown or stale readings cannot supply a share.
    services: SERVICES.map((service) => {
      const known = [
        exactUsedPercent(snapshot.usage[service], snapshot.limits[service]),
        ...snapshot.readings
          .filter(
            (reading) =>
              !reading.stale &&
              reading.basis !== 'unknown' &&
              (reading.service === service || (service === 'images' && reading.provider === 'fal')),
          )
          .map(readingPercent),
      ].filter((value): value is number => value !== null);
      const share = known.length ? Math.max(...known) : null;
      return { service, usedPercent: share };
    }),
    sources: snapshot.readings
      .filter(({ kind }) => kind !== 'cap')
      .map(({ id, label, usedPercent, resetsAt, basis, observedAt, stale, window }) => ({
        id,
        label,
        usedPercent,
        resetsAt,
        basis,
        observedAt,
        stale,
        ...(window ? { window } : {}),
      })),
  };
}

// Old workers parse the v1 bundle strictly. Encode the reason as a reserved source rather than changing its shape.
export function jobEnergyView(snapshot: EnergySnapshot, preference: EnergyPreference): EnergyView {
  const view = playerView(snapshot, preference);
  for (const source of view.sources) delete source.window;
  const binding = ring(snapshot).binding;
  if (binding) {
    view.sources.push({
      id: `${ENERGY_BINDING_SOURCE_PREFIX}${binding.id}`,
      label: 'Energy binding',
      usedPercent: null,
      resetsAt: binding.resetsAt,
      basis: 'unknown',
      observedAt: null,
      stale: false,
    });
  }
  return view;
}

export function adminView(
  snapshot: EnergySnapshot,
  preference: EnergyPreference,
  history: EnergyAdminView['history'] = [],
): EnergyAdminView {
  return {
    ...playerView(snapshot, preference),
    limits: snapshot.limits,
    usage: snapshot.usage,
    pool: { binding: bindingConstraint(snapshot.resources) },
    resources: snapshot.resources,
    caps: snapshot.caps,
    history,
    subscriptions: subscriptionEstimates(snapshot.resources, snapshot.capValues),
  };
}

// The first window a build of `amountMicroUsd` would overrun, and when it resets; null when it fits them all.
export function energyBlock(
  snapshot: EnergySnapshot,
  amountMicroUsd: number,
): { window: EnergyWindowName; resetsAt: string } | null {
  for (const window of WINDOWS) {
    const limit = snapshot.limits[window];
    if (limit !== null && snapshot.usage[window] + amountMicroUsd > limit) {
      return { window, resetsAt: snapshot.resetsAt[window] };
    }
  }
  return null;
}
