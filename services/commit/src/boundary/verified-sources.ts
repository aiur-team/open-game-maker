import { verifiedAssetSources, verifyLibraryHashes } from '@ogm/asset-cards';
import { derivativeSourceIds } from '@ogm/game-repo-template';

import type { LockTransitionInput } from './pinned-files.js';
import type { BoundaryInput } from './types.js';
import { libraryCandidates } from './library-candidates.js';

/** Resolve library provenance on the trusted host; missing evidence remains a boundary refusal. */
export async function withVerifiedSources(input: BoundaryInput, assetsRoot?: string | null): Promise<BoundaryInput> {
  input = { ...input, requireLibraryVerification: true };
  if (!assetsRoot) return input;
  const prior = (input as LockTransitionInput).baseLockfile?.assets ?? [];
  const ids = [...(input.lockfile?.assets ?? []), ...prior].flatMap(derivativeSourceIds);
  const candidates = libraryCandidates(input);
  if (candidates.length === 0 && !ids.some((id) => /^t[12]:/.test(id))) return input;
  try {
    const hashes = new Set(candidates.map(({ sha256 }) => sha256));
    const sizes = candidates.every(({ bytes }) => bytes !== undefined)
      ? new Set(candidates.map(({ bytes }) => bytes!))
      : undefined;
    const libraryVerification = candidates.length
      ? await verifyLibraryHashes(assetsRoot, hashes, sizes, input.lockfile?.assets ?? [])
      : undefined;
    const verifiedSources = await verifiedAssetSources(assetsRoot, ids);
    return { ...input, libraryVerification, verifiedSources };
  } catch {
    return input;
  }
}
