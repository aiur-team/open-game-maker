import type { BoundaryVerdict } from '@ogm/contracts';

// Remove each exception when its game completes the tracked asset-rights migration.
const LEGACY_ASSET_RIGHTS_ALLOWLIST = new Map([
  ['blobs', 'https://github.com/its-everdred/open-games/issues/1961'],
  ['restorebound', 'https://github.com/its-everdred/open-games/issues/1961'],
]);

/** This exception applies only to check reports, never to the hosted release gate. */
export function legacyPublishRightsIssue(
  repository: string,
  slug: string,
  gamePath: string,
  verdict: BoundaryVerdict,
): string | undefined {
  if (repository !== 'its-everdred/open-games' || gamePath !== `games/${slug}`) return undefined;
  if (verdict.allowed || verdict.reasons.length === 0 || verdict.reasons.some(({ code }) => code !== 'rights'))
    return undefined;
  return LEGACY_ASSET_RIGHTS_ALLOWLIST.get(slug);
}
