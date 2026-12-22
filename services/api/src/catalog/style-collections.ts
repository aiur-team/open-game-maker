import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import { licenseFor, type ResolvedCard } from '@ogm/asset-cards';

/** Read just the collections for the style picker from the published card index. */
export async function readStyleCollections(root: string, packs: string[]): Promise<Record<string, ResolvedCard>> {
  return (await readPublishedCards(root, { collectionPacks: packs }))?.collections ?? {};
}

/** Fail closed unless every pack resolves to a recognized public SPDX license. */
export function setRequiresPrivateRepository(
  packIds: readonly string[],
  resolvedLicenseFor: (packId: string) => string | undefined,
): boolean {
  return packIds.some((packId) => {
    const value = resolvedLicenseFor(packId);
    const license = value ? licenseFor(value) : undefined;
    return !license || license.id.startsWith('LicenseRef-') || license.ceiling.audience !== 'public';
  });
}
