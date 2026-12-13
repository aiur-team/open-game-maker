import { readCorePin, readCoreReleaseSet, type CorePin, type CoreReleaseSet } from '@ogm/core-release';

export { readCorePin };

export const VENDOR_PIN_PATH = 'vendor/core.json';

export type StandalonePin =
  { readonly mode: 'vendor'; readonly sha: string } | { readonly mode: 'registry'; readonly set: CoreReleaseSet };

export function readStandalonePin(vendor: string | null, registry: string | null): StandalonePin {
  if (vendor !== null && registry !== null) throw new Error('a standalone game has two core pins');
  if (registry !== null) {
    const read = readCoreReleaseSet(registry);
    if (!read.ok) throw new Error(read.reason);
    return { mode: 'registry', set: read.set };
  }
  if (vendor === null) throw new Error('the standalone game has no core pin');
  const read = readCorePin(vendor);
  if (!read.ok) throw new Error(read.reason);
  return { mode: 'vendor', sha: read.pin.sha };
}

export function isCurrent(pin: CorePin, targetSha: string): boolean {
  return pin.sha === targetSha.toLowerCase();
}

export function branchFor(targetSha: string): string {
  return `core-bump/${shortSha(targetSha)}`;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 12).toLowerCase();
}
