import { basename } from 'node:path';

import type { LockEntry } from '@ogm/contracts';

import { ATLAS_PACK, ATLAS_VERSION, atlasRowId } from './atlas-identity.js';
import { inventoryPathHash } from './inventory-snapshot-path.js';
import { assertParsedInventory, inventoryHasHash, type LibraryInventory } from './inventory-snapshot.js';
import { issueLibraryVerification, type LibraryVerification } from './vendored-inventory.js';

type Exceptions = { paths: Map<string, Set<string>>; cards: Set<string> };

function exceptions(entries: readonly LockEntry[]): Exceptions {
  const paths = new Map<string, Set<string>>();
  const cards = new Set<string>();
  const ordinary = new Set<string>();
  for (const entry of entries) {
    const row = atlasRowId(entry.id);
    for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
      const name = basename(file.path);
      if (row === undefined || ![`${row}.png`, `${row}@2x.png`, `${row}@4x.png`].includes(name)) {
        ordinary.add(file.sha256);
        continue;
      }
      const allowed = paths.get(file.sha256) ?? new Set<string>();
      allowed.add(inventoryPathHash(`packs/${ATLAS_PACK}/${ATLAS_VERSION}/extracted/rendered/${name}`));
      paths.set(file.sha256, allowed);
      cards.add(`${entry.id}\0${file.sha256}`);
    }
  }
  for (const hash of ordinary) {
    paths.delete(hash);
    for (const key of cards) if (key.endsWith(`\0${hash}`)) cards.delete(key);
  }
  return { paths, cards };
}

/** Search the checked snapshot and allow only the exact generated Atlas rows they identify. */
export function inventoryMatches(
  inventory: LibraryInventory,
  hashes: ReadonlySet<string>,
  atlasEntries: readonly LockEntry[] = [],
): Set<string> {
  assertParsedInventory(inventory);
  const allowed = exceptions(atlasEntries);
  const matches = new Set<string>();
  for (const hash of hashes) if (inventoryHasHash(inventory, hash)) matches.add(hash);
  for (const record of inventory.atlasRecords) {
    if (!hashes.has(record.sha256)) continue;
    if (record.kind === 'card' && record.cardId && allowed.cards.has(`${record.cardId}\0${record.sha256}`)) continue;
    if (record.kind === 'asset' && allowed.paths.get(record.sha256)?.has(record.path)) continue;
    matches.add(record.sha256);
  }
  return matches;
}

/**
 * Issue a scoped rights-boundary proof without exposing mutable inventory internals. The inventory knows only the
 * game's packs: `hostMatches` adds what a search of the whole host library found (`libraryMatches`).
 */
export function verifyInventoryHashes(
  inventory: LibraryInventory,
  hashes: ReadonlySet<string>,
  sizes?: ReadonlySet<number>,
  atlasEntries: readonly LockEntry[] = [],
  hostMatches: Iterable<string> = [],
): LibraryVerification {
  const matches = new Set([...inventoryMatches(inventory, hashes, atlasEntries), ...hostMatches]);
  return issueLibraryVerification(hashes, sizes, atlasEntries, matches);
}
