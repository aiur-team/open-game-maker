import { readdir, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';

import { lockEntrySchema } from '@ogm/contracts';
import { z } from 'zod';

import {
  inventoryCacheLoad,
  inventoryCacheLatest,
  inventoryCacheSet,
  inventoryStampsCurrent,
  type InventoryStamp,
} from './inventory-snapshot-cache.js';
import { atlasRowId } from './atlas-identity.js';
import { inventoryDigest, serializeLibraryInventory } from './inventory-snapshot-compact.js';
import { inventoryHasPrivateData } from './inventory-snapshot-privacy.js';
import { assertUniqueJsonKeys } from './inventory-snapshot-json.js';
import { MAX_LIBRARY_INVENTORY_BYTES } from './inventory-snapshot-limits.js';
import { packsOf, scanInventory, type PackProgress } from './inventory-snapshot-scan.js';
import { issueAssetSources, type Source } from './verified-sources.js';

export const LIBRARY_INVENTORY_FILE = 'assets.inventory.json';
export { MAX_LIBRARY_INVENTORY_BYTES } from './inventory-snapshot-limits.js';

class InventorySizeError extends Error {
  constructor() {
    super(`inventory exceeds the ${MAX_LIBRARY_INVENTORY_BYTES / (1024 * 1024)} MiB metadata boundary`);
  }
}

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const rights = lockEntrySchema.shape.rights;
const sourceSchema = z.strictObject({
  id: lockEntrySchema.shape.id,
  license: lockEntrySchema.shape.license,
  rights: z.strictObject({
    uses: rights.shape.uses,
    audience: rights.shape.audience,
    redistribution: rights.shape.redistribution,
    attribution: rights.shape.attribution,
  }),
  derived_from: lockEntrySchema.shape.derived_from,
});
const inventorySchema = z.strictObject({
  version: z.literal(4),
  packs: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/u)),
  sourceIds: z.array(lockEntrySchema.shape.id),
  recordsSha256: digest,
  hashes: z.string(),
  atlasRecords: z.array(
    z.strictObject({
      path: digest,
      sha256: digest,
      kind: z.enum(['asset', 'card']),
      cardId: lockEntrySchema.shape.id.optional(),
    }),
  ),
  sources: z.array(sourceSchema),
  sha256: digest,
});

export type LibraryInventory = z.infer<typeof inventorySchema>;
export type InventoryHostVerification = Readonly<{ sha256: string }>;

const parsedInventories = new WeakSet<object>();
const packedHashes = new WeakMap<LibraryInventory, Buffer>();
const hostVerifications = new WeakSet<InventoryHostVerification>();

function hostProof(sha256: string): InventoryHostVerification {
  const proof = Object.freeze({ sha256 });
  hostVerifications.add(proof);
  return proof;
}

/** A host proof cannot be fabricated or transferred to a different snapshot. */
export function isInventoryHostVerification(proof: unknown, sha256: string): proof is InventoryHostVerification {
  return (
    !!proof &&
    typeof proof === 'object' &&
    hostVerifications.has(proof as InventoryHostVerification) &&
    (proof as InventoryHostVerification).sha256 === sha256
  );
}

function freeze(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const nested of Object.values(value)) freeze(nested);
  Object.freeze(value);
}

/** Parse and freeze a portable snapshot, detecting any alteration to its content. */
export function parseLibraryInventory(text: string): LibraryInventory {
  if (Buffer.byteLength(text) > MAX_LIBRARY_INVENTORY_BYTES) throw new InventorySizeError();
  try {
    const value: unknown = JSON.parse(text);
    assertUniqueJsonKeys(text);
    const result = inventorySchema.parse(value);
    if (inventoryHasPrivateData(result.sources))
      throw new Error('private source metadata cannot be included in inventory');
    const { sha256, ...content } = result;
    if (inventoryDigest(content) !== sha256) throw new Error('inventory checksum mismatch');
    const packed = Buffer.from(result.hashes, 'base64');
    if (packed.toString('base64') !== result.hashes || packed.length % 32 !== 0)
      throw new Error('invalid packed hashes');
    for (let offset = 32; offset < packed.length; offset += 32) {
      if (Buffer.compare(packed.subarray(offset - 32, offset), packed.subarray(offset, offset + 32)) >= 0)
        throw new Error('inventory hashes are not sorted and unique');
    }
    for (const record of result.atlasRecords) {
      if (
        record.kind === 'card' ? !record.cardId || atlasRowId(record.cardId) === undefined : record.cardId !== undefined
      )
        throw new Error('invalid Atlas inventory record');
    }
    freeze(result);
    parsedInventories.add(result);
    packedHashes.set(result, packed);
    return result;
  } catch (error) {
    throw new Error('inventory checksum or format mismatch', { cause: error });
  }
}

export function assertParsedInventory(inventory: LibraryInventory): void {
  if (!parsedInventories.has(inventory)) throw new Error('inventory checksum or format mismatch');
}

export function inventoryHasHash(inventory: LibraryInventory, hash: string): boolean {
  assertParsedInventory(inventory);
  if (!/^[a-f0-9]{64}$/u.test(hash)) return false;
  const values = packedHashes.get(inventory)!;
  const target = Buffer.from(hash, 'hex');
  let low = 0;
  let high = values.length / 32;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const order = Buffer.compare(values.subarray(middle * 32, middle * 32 + 32), target);
    if (order === 0) return true;
    if (order < 0) low = middle + 1;
    else high = middle;
  }
  return false;
}

async function snapshot(
  root: string,
  sourceIds: readonly string[],
  packs: readonly string[],
  prior: readonly InventoryStamp[] = [],
  onPack?: (progress: PackProgress) => void,
): Promise<{ inventory: LibraryInventory; stamps: InventoryStamp[] }> {
  await readdir(root); // Preserve errors for a host library that is actually unreachable.
  try {
    const scanned = await scanInventory(root, [...new Set(sourceIds)].sort(), packs, prior, onPack);
    const text = serializeLibraryInventory(scanned.records, sourceIds, scanned.sources, scanned.packs);
    return { inventory: parseLibraryInventory(text), stamps: scanned.stamps };
  } catch (error) {
    if (
      error instanceof InventorySizeError ||
      (error instanceof Error && error.message === 'private source metadata cannot be included in inventory')
    )
      throw error;
    if (['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    const pack = (error as { pack?: string }).pack;
    const message = `inventory mismatch: host library is incomplete or changed${pack ? `: ${pack}` : ''}`;
    throw new Error(message, { cause: error });
  }
}

/** The packs of these assets that the inventory says nothing about: it was made before the game used them. */
export function uncoveredPacks(inventory: LibraryInventory, ids: Iterable<string>): string[] {
  assertParsedInventory(inventory);
  return packsOf(ids).filter((pack) => !inventory.packs.includes(pack));
}

/** Generate the manifest on the host before committing it to the game repository. */
export async function createLibraryInventory(
  root: string,
  sourceIds: readonly string[],
  /** Only the packs of the game's own `assetIds` and those of `sourceIds` are read, each reported to `onPack` first. */
  options: { cacheDir?: string; assetIds?: readonly string[]; onPack?: (progress: PackProgress) => void } = {},
): Promise<string> {
  const packs = packsOf([...sourceIds, ...(options.assetIds ?? [])]);
  root = await realpath(resolve(root));
  const cached = await inventoryCacheLatest(root, options.cacheDir);
  let prior: InventoryStamp[] = [];
  if (cached) {
    try {
      const inventory = parseLibraryInventory(cached.text);
      if (inventory.sha256 === cached.inventory) {
        prior = cached.stamps;
        if (
          JSON.stringify(inventory.sourceIds) === JSON.stringify([...new Set(sourceIds)].sort()) &&
          JSON.stringify(inventory.packs) ===
            JSON.stringify([...new Set([...packs, ...packsOf(inventory.sources.map(({ id }) => id))])].sort()) &&
          (await inventoryStampsCurrent(root, prior))
        ) {
          if (Buffer.byteLength(cached.text) + 1 > MAX_LIBRARY_INVENTORY_BYTES) throw new InventorySizeError();
          return `${cached.text}\n`;
        }
      }
    } catch (error) {
      if (error instanceof InventorySizeError) throw error;
      // An unusable cache can never authorize an inventory; scan the host instead.
    }
  }
  const result = await snapshot(root, sourceIds, packs, prior, options.onPack);
  const text = JSON.stringify(result.inventory);
  if (Buffer.byteLength(text) + 1 > MAX_LIBRARY_INVENTORY_BYTES) throw new InventorySizeError();
  await inventoryCacheSet(root, result.inventory.sha256, result.stamps, text, options.cacheDir);
  return `${text}\n`;
}

/** Compare the committed manifest to every file of its packs on the host, not just the queried asset hashes. */
export async function verifyLibraryInventory(
  root: string,
  inventory: LibraryInventory,
  options: { fresh?: boolean; cacheDir?: string } = {},
): Promise<InventoryHostVerification> {
  assertParsedInventory(inventory);
  root = await realpath(resolve(root));
  await readdir(root);
  const prior = await inventoryCacheLoad(root, inventory.sha256, options.cacheDir);
  let stamps: InventoryStamp[] = [];
  if (prior) {
    try {
      const cached = parseLibraryInventory(prior.text);
      if (cached.sha256 === inventory.sha256) {
        stamps = prior.stamps;
        // Even fresh release checks re-stat every recorded directory and file on the host.
        if (await inventoryStampsCurrent(root, stamps)) return hostProof(inventory.sha256);
      }
    } catch {
      // A cache check cannot replace the real scan or hide a host error.
    }
  }
  const actual = await snapshot(root, inventory.sourceIds, inventory.packs, stamps);
  if (actual.inventory.sha256 !== inventory.sha256) {
    throw new Error(`inventory mismatch: expected ${inventory.sha256}, actual ${actual.inventory.sha256}`);
  }
  await inventoryCacheSet(root, inventory.sha256, actual.stamps, JSON.stringify(actual.inventory), options.cacheDir);
  return hostProof(inventory.sha256);
}

/** Offline source data is meaningful only as part of a checksum-validated manifest. */
export function inventorySources(inventory: LibraryInventory): ReadonlyMap<string, Source> {
  assertParsedInventory(inventory);
  return issueAssetSources(inventory.sources);
}

export { inventoryMatches, verifyInventoryHashes } from './inventory-snapshot-hashes.js';
