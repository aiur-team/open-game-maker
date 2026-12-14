import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import type { ResolvedCard } from '@ogm/asset-cards';

/** Read just the collections for the style picker from the published card index. */
export async function readStyleCollections(root: string, packs: string[]): Promise<Record<string, ResolvedCard>> {
  return (await readPublishedCards(root, { collectionPacks: packs }))?.collections ?? {};
}
