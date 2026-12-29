import {
  inventorySources,
  libraryMatches,
  packOf,
  parseLibraryInventory,
  uncoveredPacks,
  verifiedAssetSources,
  verifyInventoryHashes,
  verifyLibraryHashes,
  verifyLibraryInventory,
} from '@ogm/asset-cards';
import type { LockEntry } from '@ogm/contracts';
import { derivativeSourceIds } from '@ogm/game-repo-template';
import { leavesAssetFilesAlone } from './asset-free-save.js';
import type { BoundaryInput } from './types.js';
import { withFreeLibraryCopies } from './file-grants.js';
import { libraryCandidates } from './library-candidates.js';
import { withProvenanceEvidence } from './provenance-input.js';
import { isVendored } from './rules/vendored.js';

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

/** What the game's own files were made from, and what those sources were made from in turn. */
function ownSourceIds(assets: readonly LockEntry[]): ReadonlySet<string> {
  const entries = new Map(assets.map((entry) => [entry.id, entry]));
  const ids = new Set(assets.filter(isVendored).flatMap(derivativeSourceIds));
  // A Set also visits what is added while it is read.
  for (const id of ids) {
    const entry = entries.get(id);
    if (entry) derivativeSourceIds(entry).forEach((source) => ids.add(source));
  }
  return ids;
}

/**
 * An editor save that leaves the game's own files alone (#3680) has nothing to compare with the library. The rights of
 * what those files were made from are still checked, against current cards. Only those packs are read: a release reads
 * every entry's sources, dozens of packs in some games, which is too slow for a save.
 */
async function withCurrentSources(input: BoundaryInput, assetsRoot: string | null | undefined): Promise<BoundaryInput> {
  const sourceIds = ownSourceIds(input.lockfile?.assets ?? []);
  if (!assetsRoot || sourceIds.size === 0) return input;
  try {
    return { ...input, verifiedSources: await verifiedAssetSources(assetsRoot, sourceIds) };
  } catch {
    return { ...input, inventoryFailure: 'host asset library verification is unavailable', inventoryUnavailable: true };
  }
}

/**
 * A release must check the committed snapshot against the host, even after a cached check. The snapshot knows only the
 * packs the game uses, so on the host the files to check are also compared with the whole library. A commit check asks
 * only about the files it changes, and with none of them nothing is read.
 */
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
    if (!options.requireHost && leavesAssetFilesAlone(input)) return withCurrentSources(input, assetsRoot);
    return { ...input, inventoryFailure: 'asset inventory manifest is missing' };
  }

  let inventory;
  try {
    inventory = parseLibraryInventory(input.inventoryText);
  } catch {
    return { ...input, inventoryFailure: 'asset inventory manifest is invalid or its hash does not match' };
  }
  input = { ...input, inventoryHashPayload: inventory.hashes };
  const assets = input.lockfile?.assets ?? [];
  const uncovered = uncoveredPacks(
    inventory,
    assets.flatMap((entry) => [entry.id, ...derivativeSourceIds(entry)]),
  );
  if (uncovered.length) {
    const inventoryFailure = `asset inventory does not cover ${uncovered.join(', ')}; run gm assets inventory`;
    return { ...input, inventoryFailure };
  }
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
  let hostMatches: ReadonlySet<string> | undefined;
  if (assetsRoot) {
    const unavailable = {
      ...input,
      inventoryFailure: 'host asset library verification is unavailable',
      inventoryUnavailable: true,
    };
    // As in withHostSources: without sizes the scan would hash every library file.
    if (!sizes) return unavailable;
    try {
      hostMatches = await libraryMatches(assetsRoot, hashes, sizes, assets, new Set(inventory.packs));
    } catch {
      return unavailable;
    }
  }
  return {
    ...input,
    libraryVerification: verifyInventoryHashes(inventory, hashes, sizes, assets, hostMatches),
    verifiedSources: inventorySources(inventory),
  };
}
