import {
  provenanceEntries,
  provenanceSourceIds,
  readProvenanceGrants,
  verifiedProvenanceSources,
  type PinnedSource,
} from '@ogm/asset-cards';

import type { BoundaryInput } from './types.js';

/** Grants bind to the game's folder in the instance repository; a standalone repository has none to bind to. */
export function boundaryGameFolder(gamePath: string | undefined): string | undefined {
  const match = /^games\/([a-z0-9][a-z0-9-]*)\/?$/.exec(gamePath?.replaceAll('\\', '/') ?? '');
  return match?.[1];
}

export async function withProvenanceEvidence(input: BoundaryInput, assetsRoot?: string | null): Promise<BoundaryInput> {
  const assets = input.lockfile?.assets ?? [];
  if (provenanceEntries(assets).length === 0) return input;
  const game = boundaryGameFolder(input.gamePath);
  if (!assetsRoot) return { ...input, provenance: { game, sources: new Map(), grants: undefined } };
  const [grants, sources] = await Promise.all([
    game ? readProvenanceGrants(assetsRoot, game).catch(() => undefined) : undefined,
    verifiedProvenanceSources(assetsRoot, provenanceSourceIds(assets)).catch(() => new Map<string, PinnedSource>()),
  ]);
  return { ...input, provenance: { game, sources, grants } };
}
