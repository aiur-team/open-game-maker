import type { EnergySource } from '@ogm/contracts/browser';
import { combinedPercent } from '../../components/glass/combined-percent';

export type Resource = 'minerals' | 'gas';
export const BOTH = 'Minerals and Gas';
export const RESOURCE_NAMES = { minerals: 'Minerals', gas: 'Gas' } as const;

export function resourceReadings(sources: EnergySource[], resource: Resource): EnergySource[] {
  return sources.filter(({ id }) => (resource === 'gas' ? id === 'fal' : /^(claude|codex):/.test(id)));
}

export function remainingPercent(sources: EnergySource[]): number | null {
  const values = sources.flatMap(({ usedPercent, stale, basis }) =>
    usedPercent === null || stale || basis === 'unknown' ? [] : [usedPercent],
  );
  return values.length ? Math.round(100 - Math.max(...values)) : null;
}

/** The one Minerals and Gas meter (#4035). `known` names what the figure covers, so a lone reading is not taken for both. */
export function combinedReading(sources: EnergySource[] | undefined) {
  const minerals = remainingPercent(resourceReadings(sources ?? [], 'minerals'));
  const gas = remainingPercent(resourceReadings(sources ?? [], 'gas'));
  const known = minerals !== null && gas === null ? 'Minerals' : minerals === null && gas !== null ? 'Gas' : BOTH;
  return { minerals, gas, left: combinedPercent(minerals, gas), known };
}

/** The current reading that sets a resource's figure; its reset and period are the figure's. */
export function bindingReading(sources: EnergySource[], left: number | null): EnergySource | undefined {
  return sources.find(
    ({ usedPercent, stale, basis }) =>
      left !== null && usedPercent !== null && !stale && basis !== 'unknown' && Math.round(100 - usedPercent) === left,
  );
}

const PROVIDERS = [
  { id: 'openrouter', name: 'OpenRouter' },
  { id: 'elevenlabs', name: 'ElevenLabs' },
] as const;
const isFrom = (provider: string, { id }: EnergySource) => id === provider || id.startsWith(`${provider}:`);

/** What is left at the paid services other than Gas; null when there is no current reading. */
export function providerReadings(sources: EnergySource[] | undefined) {
  return PROVIDERS.map(({ id, name }) => ({
    id,
    name,
    left: remainingPercent((sources ?? []).filter((source) => isFrom(id, source))),
  }));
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
