import { basename, resolve } from 'node:path';

import {
  provenanceEntries,
  provenanceSourceIds,
  readProvenanceGrants,
  verifiedProvenanceSources,
  verifyProvenance,
  type ProvenanceAudience,
  type ProvenanceOperation,
} from '@ogm/asset-cards';
import type { AssetsLock } from '@ogm/contracts';

import type { GmContext } from './command.js';
import type { Refusal } from './rules.js';

/** The delivery a check asks about: an export names its own audience, otherwise the game's audience applies. */
export function provenanceDestination(
  lock: AssetsLock,
  visibility: 'public' | 'private',
  exportMode: 'personal' | 'shareable' | undefined,
): { operation: ProvenanceOperation; audience: ProvenanceAudience } {
  if (exportMode) return { operation: 'export', audience: exportMode === 'shareable' ? 'public' : 'private' };
  return { operation: 'embed', audience: lock.audience === 'public' || visibility === 'public' ? 'public' : 'private' };
}

/** A game folder name, or undefined when it cannot name a game (grants then never apply). */
function gameFolderId(folder: string | undefined): string | undefined {
  return folder !== undefined && /^[a-z0-9][a-z0-9-]*$/.test(folder) ? folder : undefined;
}

/**
 * Agent-made assets (#3215): a lock record is an assertion, cleared only by a host grant for this game folder. Without
 * the host library nothing can clear it, so every record is refused.
 */
export async function provenanceRefusals(
  assetsRoot: string | null,
  folder: string | undefined,
  lock: AssetsLock,
  destination: { operation: ProvenanceOperation; audience: ProvenanceAudience },
): Promise<Refusal[]> {
  if (provenanceEntries(lock.assets).length === 0) return [];
  const game = gameFolderId(folder);
  const [grants, sources] = await Promise.all([
    assetsRoot && game ? readProvenanceGrants(assetsRoot, game).catch(() => undefined) : undefined,
    assetsRoot ? verifiedProvenanceSources(assetsRoot, provenanceSourceIds(lock.assets)) : new Map(),
  ]);
  return verifyProvenance({ game, entries: lock.assets, sources, grants, ...destination }).map((finding) => ({
    code: 'rights',
    rule: 'provenance',
    id: finding.id,
    path: finding.path,
    detail: `${finding.detail}. Try: ${finding.fix}`,
  }));
}

/** `gm check assets`; `gm build assets` passes skipFiles so a draft builds while its record awaits a grant. */
export function assetCheckProvenance(
  ctx: Pick<GmContext, 'cwd' | 'assetsRoot'>,
  lock: AssetsLock,
  visibility: 'public' | 'private',
  exportMode: 'personal' | 'shareable' | undefined,
  skipFiles: boolean,
): Promise<Refusal[]> {
  if (skipFiles) return Promise.resolve([]);
  const destination = provenanceDestination(lock, visibility, exportMode);
  return provenanceRefusals(ctx.assetsRoot, basename(resolve(ctx.cwd)), lock, destination);
}
