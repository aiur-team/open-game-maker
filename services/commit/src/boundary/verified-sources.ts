import {
  inventorySources,
  parseLibraryInventory,
  verifyInventoryHashes,
  verifyLibraryInventory,
} from '@ogm/asset-cards';
import type { BoundaryInput } from './types.js';
import { libraryCandidates } from './library-candidates.js';

function libraryChanged(error: unknown): boolean {
  for (let depth = 0; depth < 5 && error instanceof Error; depth += 1, error = error.cause) {
    if (/library changed during (?:inventory )?scan/i.test(error.message)) return true;
  }
  return false;
}

/** A release must check the committed snapshot against the host, even after a cached check. */
export async function withVerifiedSources(
  input: BoundaryInput,
  assetsRoot?: string | null,
  options: { requireHost?: boolean } = {},
): Promise<BoundaryInput> {
  input = { ...input, requireLibraryVerification: true };
  const hasVendored = (input.lockfile?.assets ?? []).some((entry) => (entry.source ?? 'vendored') === 'vendored');
  if (!hasVendored && input.inventoryText == null) return input;
  if (!input.inventoryText) return { ...input, inventoryFailure: 'asset inventory manifest is missing' };

  let inventory;
  try {
    inventory = parseLibraryInventory(input.inventoryText);
  } catch {
    return { ...input, inventoryFailure: 'asset inventory manifest is invalid or its hash does not match' };
  }
  input = { ...input, inventoryHashPayload: inventory.hashes };
  if (!assetsRoot && options.requireHost) {
    return { ...input, inventoryFailure: 'host asset library verification is unavailable', inventoryUnavailable: true };
  }
  if (assetsRoot) {
    try {
      await verifyLibraryInventory(assetsRoot, inventory, { fresh: options.requireHost === true });
    } catch (error) {
      const mismatch = error instanceof Error && /inventory mismatch/i.test(error.message) && !libraryChanged(error);
      return {
        ...input,
        inventoryUnavailable: !mismatch,
        inventoryFailure: mismatch
          ? 'asset inventory mismatch with the host library'
          : 'host asset library verification is unavailable',
      };
    }
  }
  const candidates = libraryCandidates(input);
  const hashes = new Set(candidates.map(({ sha256 }) => sha256));
  const sizes = candidates.every(({ bytes }) => bytes !== undefined)
    ? new Set(candidates.map(({ bytes }) => bytes!))
    : undefined;
  return {
    ...input,
    libraryVerification: verifyInventoryHashes(inventory, hashes, sizes, input.lockfile?.assets ?? []),
    verifiedSources: inventorySources(inventory),
  };
}
