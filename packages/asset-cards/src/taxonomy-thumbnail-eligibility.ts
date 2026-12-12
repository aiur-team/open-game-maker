import { ATLAS_COLLECTION_ID, ATLAS_PACK } from './atlas.js';
import { atlasMonsterSubset, existingAtlasIds } from './atlas-batch.js';
import { atlasAssignment } from './atlas-taxonomy.js';
import { catalogAssetVisible } from './catalog-state.js';
import { atlasRow } from './catalog-ids.js';
import { atlasTaxonomy, taxonomyPackSets } from './catalog-taxonomy-data.js';
import { taxonomyAssetIndex } from './catalog-taxonomy-index.js';
import { catalogTaxonomy } from './catalog-taxonomy.js';
import type { CatalogIndex } from './catalog.js';
import { taxonomyThumbnailNodePaths } from './taxonomy-thumbnail-selection.js';
import { taxonomyThumbnailNodeKey, thumbnailRightsKey, type TaxonomyThumbnail } from './taxonomy-thumbnail-store.js';
import type { TaxonomyAssignment } from './taxonomy.js';

async function eligibleSources(catalog: CatalogIndex, ids: ReadonlySet<string>) {
  const sets = taxonomyPackSets();
  const { byId } = await taxonomyAssetIndex(catalog.assets);
  const assignments = new Map<string, { nodes: Set<string>; rights: string }>();
  const record = (source: TaxonomyAssignment, rights: string) => {
    assignments.set(source.id, {
      nodes: new Set(taxonomyThumbnailNodePaths(source).map(taxonomyThumbnailNodeKey)),
      rights,
    });
  };

  const atlas = catalog.atlas;
  const collection = atlas?.cards.collections[ATLAS_COLLECTION_ID];
  const hasAtlas = atlas && collection && catalog.packs.some((pack) => pack.id === ATLAS_PACK);
  const atlasIds: string[] = [];
  for (const id of ids) {
    if (hasAtlas && atlasRow(id) !== undefined) {
      atlasIds.push(id);
      continue;
    }
    const asset = byId.get(id);
    if (asset && asset.cardType !== 'collection' && catalogAssetVisible(asset) && asset.rights.uses.length)
      record(catalogTaxonomy(asset, sets), thumbnailRightsKey(asset.rights));
  }
  if (
    atlas &&
    collection?.resolved.rights.uses.length &&
    collection.status !== 'quarantined' &&
    collection.status !== 'rejected' &&
    atlasIds.length
  ) {
    const base = atlasTaxonomy(collection, sets);
    const existing = existingAtlasIds(atlas.root, atlasIds);
    const monsters = atlasMonsterSubset(
      atlas.root,
      [...existing].map((id) => atlasRow(id)!),
    );
    const rights = thumbnailRightsKey(collection.resolved.rights);
    for (const id of existing) record(atlasAssignment(base, id, monsters.has(atlasRow(id)!)), rights);
  }
  return assignments;
}

/** Resolve the current rights and taxonomy of the contributors to one or more thumbnails. */
export async function taxonomyThumbnailEligibility(
  catalog: CatalogIndex,
  entries: Iterable<Pick<TaxonomyThumbnail, 'assetIds'>>,
): Promise<(key: string, entry: Pick<TaxonomyThumbnail, 'kind' | 'assetIds' | 'rights'>) => boolean> {
  const ids = new Set<string>();
  for (const entry of entries) for (const id of entry.assetIds) ids.add(id);
  if (!ids.size) return () => false;
  const sources = await eligibleSources(catalog, ids);
  return (key, entry) => {
    if (!entry.assetIds.length) return false;
    if (entry.kind === 'grid') {
      // A grid may include an original raster image. A rights change requires a fresh selection.
      const { rights } = entry;
      return (
        rights?.length === entry.assetIds.length &&
        entry.assetIds.every((id, index) => {
          const source = sources.get(id);
          return source?.nodes.has(key) && source.rights === rights[index];
        })
      );
    }
    // A scene may have dressing from elsewhere, but all depicted assets need current rights.
    return (
      entry.assetIds.some((id) => sources.get(id)?.nodes.has(key)) && entry.assetIds.every((id) => sources.has(id))
    );
  };
}
