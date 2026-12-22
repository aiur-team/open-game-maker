import {
  inventorySources,
  packOf,
  parseLibraryInventory,
  verifiedAssetSources,
  verifyInventoryHashes,
  verifyLibraryHashes,
  verifyLibraryInventory,
} from '@ogm/asset-cards';
import { derivativeSourceIds } from '@ogm/game-repo-template';
import type { BoundaryInput } from './types.js';
import { withFreeLibraryCopies } from './file-grants.js';
import { libraryCandidates } from './library-candidates.js';
import { withProvenanceEvidence } from './provenance-input.js';

function libraryChanged(error: unknown): boolean {
  for (let depth = 0; depth < 5 && error instanceof Error; depth += 1, error = error.cause) {
    if (/library changed during (?:inventory )?scan/i.test(error.message)) return true;
  }
  return false;
}

function candidateHashes(input: BoundaryInput) {
  const candidates = libraryCandidates(input);
  const hashes = new Set(candidates.map(({ sha256 }) => sha256));
  const sizes = candidates.every(({ bytes }) => bytes !== undefined)
    ? new Set(candidates.map(({ bytes }) => bytes!))
    : undefined;
  return { hashes, sizes };
}

/**
 * A game without a committed snapshot (core #3407) is checked against the host library itself: candidate files against
 * every library file, derivative rights against current cards, and pack completeness only for the packs the game ships.
 */
async function withHostSources(input: BoundaryInput, assetsRoot: string): Promise<BoundaryInput> {
  const unavailable = {
    ...input,
    inventoryFailure: 'host asset library verification is unavailable',
    inventoryUnavailable: true,
  };
  const assets = input.lockfile?.assets ?? [];
  const sourceIds = assets.flatMap(derivativeSourceIds);
  const packs = new Set(
    [...assets.map((entry) => entry.id), ...sourceIds].flatMap((id) => {
      const pack = packOf(id);
      return pack ? [pack] : [];
    }),
  );
  const { hashes, sizes } = candidateHashes(input);
  // Without sizes the scan would hash every library file; refuse rather than stall the release.
  if (!sizes) return unavailable;
  try {
    const [libraryVerification, verifiedSources] = await Promise.all([
      verifyLibraryHashes(assetsRoot, hashes, sizes, assets, packs),
      verifiedAssetSources(assetsRoot, sourceIds),
    ]);
    return { ...input, libraryVerification, verifiedSources };
  } catch {
    return unavailable;
  }
}

/** A release must check the committed snapshot against the host, even after a cached check. */
export async function withVerifiedSources(
  input: BoundaryInput,
  assetsRoot?: string | null,
  options: { requireHost?: boolean } = {},
): Promise<BoundaryInput> {
  input = await withFreeLibraryCopies(await withProvenanceEvidence(input, assetsRoot), assetsRoot);
  input = { ...input, requireLibraryVerification: true };
  const hasVendored = (input.lockfile?.assets ?? []).some((entry) => (entry.source ?? 'vendored') === 'vendored');
  if (!hasVendored && input.inventoryText == null) return input;
  if (!input.inventoryText) {
    // Releases only: the full host scan takes minutes, too slow for every commit check.
    if (assetsRoot && options.requireHost) return withHostSources(input, assetsRoot);
    return { ...input, inventoryFailure: 'asset inventory manifest is missing' };
  }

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
  const { hashes, sizes } = candidateHashes(input);
  return {
    ...input,
    libraryVerification: verifyInventoryHashes(inventory, hashes, sizes, input.lockfile?.assets ?? []),
    verifiedSources: inventorySources(inventory),
  };
}
