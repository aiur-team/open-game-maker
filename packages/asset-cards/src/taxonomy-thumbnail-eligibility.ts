import { atlasMonsterSubset, existingAtlasIds } from './atlas-batch.js';
import { atlasAssignment } from './atlas-taxonomy.js';
import { catalogAssetVisible } from './catalog-state.js';
import { atlasRow } from './catalog-ids.js';
import { atlasTaxonomy, taxonomyAtlas, taxonomyPackSets } from './catalog-taxonomy-data.js';
import { taxonomyAssetIndex } from './catalog-taxonomy-index.js';
import { catalogTaxonomy } from './catalog-taxonomy.js';
import type { CatalogSource } from './catalog-snapshot.js';
import { taxonomyThumbnailNodePaths } from './taxonomy-thumbnail-selection.js';
import { taxonomyThumbnailNodeKey, thumbnailRightsKey, type TaxonomyThumbnail } from './taxonomy-thumbnail-store.js';
import type { TaxonomyAssignment } from './taxonomy.js';

async function eligibleSources(catalog: CatalogSource, ids: ReadonlySet<string>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const sets = taxonomyPackSets();
  const byId = catalog.snapshot ?? (await taxonomyAssetIndex(catalog.assets)).byId;
  signal?.throwIfAborted();
  const assignments = new Map<string, { nodes: Set<string>; rights: string; canAppearInScene: boolean }>();
  const record = (source: TaxonomyAssignment, rights: Parameters<typeof thumbnailRightsKey>[0]) => {
    assignments.set(source.id, {
      nodes: new Set(taxonomyThumbnailNodePaths(source).map(taxonomyThumbnailNodeKey)),
      rights: thumbnailRightsKey(rights),
      canAppearInScene: rights.uses.includes('in-game') || rights.uses.includes('placeholder'),
    });
  };

  const atlas = taxonomyAtlas(catalog);
  const collection = atlas?.collection;
  const atlasIds: string[] = [];
  let processed = 0;
  for (const id of ids) {
    if (++processed % 128 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      signal?.throwIfAborted();
    }
    if (atlas && atlasRow(id) !== undefined) {
      atlasIds.push(id);
      continue;
    }
    const asset = 'asset' in byId ? byId.asset(id) : byId.get(id);
    if (asset && asset.cardType !== 'collection' && catalogAssetVisible(asset) && asset.rights.uses.length)
      record(catalogTaxonomy(asset, sets), asset.rights);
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
    for (const id of existing)
      record(atlasAssignment(base, id, monsters.has(atlasRow(id)!)), collection.resolved.rights);
  }
  return assignments;
}

/** Resolve the current rights and taxonomy of the contributors to one or more thumbnails. */
export async function taxonomyThumbnailEligibility(
  catalog: CatalogSource,
  entries: Iterable<Pick<TaxonomyThumbnail, 'assetIds'>>,
  signal?: AbortSignal,
): Promise<(key: string, entry: Pick<TaxonomyThumbnail, 'kind' | 'assetIds' | 'rights'>) => boolean> {
  signal?.throwIfAborted();
  const ids = new Set<string>();
  for (const entry of entries) for (const id of entry.assetIds) ids.add(id);
  if (!ids.size) return () => false;
  const sources = await eligibleSources(catalog, ids, signal);
  if (catalog.snapshot && !catalog.snapshot.isCurrent()) return () => false;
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
    // A capture can include dressing from another node and can come from a private draft.
    return (
      entry.assetIds.some((id) => sources.get(id)?.nodes.has(key)) &&
      entry.assetIds.every((id) => sources.get(id)?.canAppearInScene)
    );
  };
}
