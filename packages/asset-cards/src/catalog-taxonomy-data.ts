import { ATLAS_COLLECTION_ID, ATLAS_PACK } from './atlas.js';
import { loadFamilies } from './families.js';
import { classifyTaxonomy } from './taxonomy.js';
import type { ResolvedCard } from './types.js';

/** Match setFor's first-match precedence without re-reading the registry for each asset. */
export function taxonomyPackSets(): Map<string, string> {
  const result = new Map<string, string>();
  for (const family of loadFamilies())
    for (const set of family.sets) for (const pack of set.packs) if (!result.has(pack.id)) result.set(pack.id, set.id);
  return result;
}

export function atlasTaxonomy(collection: ResolvedCard, sets: ReadonlyMap<string, string>) {
  return classifyTaxonomy({
    id: ATLAS_COLLECTION_ID,
    pack: ATLAS_PACK,
    kind: 'sprite',
    subkind: 'item',
    pixelArt: true,
    styleFamily: collection.resolved.style_family,
    set: collection.resolved.set ?? sets.get(ATLAS_PACK),
    license: collection.resolved.license,
  });
}
