import type { EnergySource } from '@ogm/contracts/browser';

export type Resource = 'minerals' | 'gas';

export function resourceReadings(sources: EnergySource[], resource: Resource): EnergySource[] {
  return sources.filter(({ id }) => (resource === 'gas' ? id === 'fal' : /^(claude|codex):/.test(id)));
}

export function remainingPercent(sources: EnergySource[]): number | null {
  const values = sources.flatMap(({ usedPercent, stale, basis }) =>
    usedPercent === null || stale || basis === 'unknown' ? [] : [usedPercent],
  );
  return values.length ? Math.round(100 - Math.max(...values)) : null;
}

export function isEstimatedRemaining(sources: EnergySource[], remaining: number | null): boolean {
  return (
    remaining !== null &&
    sources.some(
      ({ usedPercent, basis, stale }) =>
        usedPercent !== null && !stale && basis === 'estimate' && Math.round(100 - usedPercent) === remaining,
    )
  );
}
