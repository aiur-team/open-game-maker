import { isDeepStrictEqual } from 'node:util';

import {
  inventoryHasPrivateData,
  inventoryMatches,
  inventorySources,
  isInventoryHostVerification,
  parseLibraryInventory,
  uncoveredPacks,
  type InventoryHostVerification,
} from '@ogm/asset-cards';
import type { AssetsLock } from '@ogm/contracts';

import { derivativeFailures, derivativeSourceIds, type DerivativeSource } from './derivative-rights.js';

/** A scaffold must carry the same offline evidence that its build and release checks consume. */
export function checkedStandaloneInventory(
  lock: AssetsLock,
  text: string | undefined,
  hostSources: ReadonlyMap<string, DerivativeSource> | undefined,
  hostVerification: InventoryHostVerification | undefined,
): void {
  if (!text) throw new Error('assets.inventory.json is required for vendored assets');
  const inventory = parseLibraryInventory(text);
  if (!isInventoryHostVerification(hostVerification, inventory.sha256))
    throw new Error('host inventory verification is missing or does not match the snapshot');
  const uncovered = uncoveredPacks(
    inventory,
    lock.assets.flatMap((entry) => [entry.id, ...derivativeSourceIds(entry)]),
  );
  if (uncovered.length) throw new Error(`asset inventory does not cover ${uncovered.join(', ')}`);
  const sources = inventorySources(inventory);
  if (inventoryHasPrivateData([...sources.values()]))
    throw new Error('asset inventory carries private source metadata');
  for (const [id, source] of sources) {
    const host = hostSources?.get(id);
    if (host && !isDeepStrictEqual(source, host)) throw new Error(`${id}: asset inventory source rights mismatch`);
  }
  const failure = derivativeFailures(lock.assets, [], sources)[0];
  if (failure) throw new Error(`${failure.entry.id}: ${failure.detail}`);
  const vendored = lock.assets.filter((entry) => entry.source === 'vendored');
  const hashes = new Set(
    vendored.flatMap((entry) => [entry.sha256, ...(entry.files ?? []).map((file) => file.sha256)]),
  );
  if (inventoryMatches(inventory, hashes, vendored).size) throw new Error('asset inventory matches a library asset');
}
