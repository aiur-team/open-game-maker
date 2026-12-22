import type { EnergySource } from '@ogm/contracts/browser';

export type Resource = 'minerals' | 'gas';

export function resourceReadings(sources: EnergySource[], resource: Resource): EnergySource[] {
  return sources.filter(({ id }) => (resource === 'gas' ? id === 'fal' : /^(claude|codex):/.test(id)));
}

/** One provider's readings; a provider nobody could read has a lone unknown one under its bare name. */
export function modelReadings(sources: EnergySource[], provider: string): EnergySource[] {
  return sources.filter(({ id }) => id === provider || id.startsWith(`${provider}:`));
}

export function remainingPercent(sources: EnergySource[]): number | null {
  const values = sources.flatMap(({ usedPercent, stale, basis }) =>
    usedPercent === null || stale || basis === 'unknown' ? [] : [usedPercent],
  );
  return values.length ? Math.round(100 - Math.max(...values)) : null;
}

// The reading that sets the figure: its reset and period are the ones shown with it.
export function bindingReading(sources: EnergySource[]): EnergySource | undefined {
  const left = remainingPercent(sources);
  return sources.find(
    ({ usedPercent, stale, basis }) =>
      left !== null && usedPercent !== null && !stale && basis !== 'unknown' && Math.round(100 - usedPercent) === left,
  );
}
