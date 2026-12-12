import { existsSync } from 'node:fs';

import { ATLAS_COLLECTION_ID, ATLAS_PACK, atlasDatabasePath, isAtlasSpriteId, searchAtlasPage } from './atlas.js';
import { atlasAssignment, atlasSummary } from './atlas-taxonomy.js';
import { atlasMonsterSubset } from './atlas-batch.js';
import { catalogTaxonomy } from './catalog-taxonomy.js';
import { atlasTaxonomy, taxonomyPackSets } from './catalog-taxonomy-data.js';
import { taxonomyScope } from './catalog-taxonomy-scope.js';
import { taxonomyAssetIndex } from './catalog-taxonomy-index.js';
import type { CatalogIndex } from './catalog.js';
import { catalogAssetVisible } from './catalog-state.js';
import { taxonomyTreeBuilder, type TaxonomyFilter } from './taxonomy.js';

export type CatalogTaxonomyOptions = Omit<TaxonomyFilter, 'allowedIds'> & {
  allowedIds?: readonly string[];
  allowedPacks?: readonly string[];
  excludedIds?: readonly string[];
  dislikedIds?: readonly string[];
  all?: boolean;
  state?: 'allowed' | 'not-yet' | 'disliked';
};

/** Count individual catalogue assets, including the separately stored lazy atlas, without loading its rows. */
export async function catalogTaxonomyTree(index: CatalogIndex, options: CatalogTaxonomyOptions = {}) {
  const { allowedIds, allowedPacks, excludedIds, dislikedIds, all, state, ...filters } = options;
  const scope = taxonomyScope({ allowedIds, allowedPacks, excludedIds, dislikedIds, all, state });
  const packSets = taxonomyPackSets();
  const builder = taxonomyTreeBuilder(filters);
  const scoped = !all && (allowedIds !== undefined || allowedPacks !== undefined);
  if (scoped && ((!allowedIds?.length && !allowedPacks?.length) || (state && state !== 'allowed')))
    return builder.result();
  let candidates = index.assets;
  if (scoped) {
    const lookup = await taxonomyAssetIndex(index.assets);
    const selected = new Set<CatalogIndex['assets'][number]>();
    for (const id of allowedIds ?? []) {
      const asset = lookup.byId.get(id);
      if (asset) selected.add(asset);
    }
    let seen = 0;
    for (const id of allowedPacks ?? []) {
      for (const asset of lookup.byPack.get(id) ?? []) {
        if (seen++ % 512 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
        selected.add(asset);
      }
    }
    candidates = [...selected];
  }
  const atlas = index.atlas;
  const collection = atlas?.cards.collections[ATLAS_COLLECTION_ID];
  const pack = index.packs.find((entry) => entry.id === ATLAS_PACK);
  for (let offset = 0; offset < candidates.length; offset++) {
    if (offset % 512 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const asset = candidates[offset]!;
    if (asset.cardType === 'collection' || !catalogAssetVisible(asset)) continue;
    if (atlas && collection && pack && isAtlasSpriteId(asset.id)) continue;
    if (!scope.includes(asset.id, asset.pack.id)) continue;
    if (filters.license && filters.license !== asset.license) continue;
    builder.add(catalogTaxonomy(asset, packSets));
  }
  if (atlas && collection && pack) {
    const assignment = atlasTaxonomy(collection, packSets);
    const { allowedRows, excludedRows } = scope.atlasRows();
    const matches =
      (!filters.view || assignment.views.includes(filters.view)) &&
      (!filters.camera || assignment.cameras.includes(filters.camera)) &&
      (!filters.license || assignment.license === filters.license);
    if (matches && (allowedRows === undefined || allowedRows.length)) {
      if (!existsSync(atlasDatabasePath(atlas.root))) throw new Error('atlas taxonomy is unavailable');
      const first = searchAtlasPage(atlas.root, atlas.cards, {}, -1, 1, true, false, allowedRows, excludedRows);
      if (first.cards.length) {
        const summary =
          allowedRows !== undefined && allowedRows.length <= 1000
            ? { total: 0, monsters: atlasMonsterSubset(atlas.root, allowedRows) }
            : await atlasSummary(atlas.root);
        let total =
          allowedRows === undefined
            ? summary.total
            : searchAtlasPage(atlas.root, atlas.cards, {}, -1, 1, true, true, allowedRows, excludedRows).total;
        if (allowedRows === undefined && excludedRows.length)
          total -= searchAtlasPage(atlas.root, atlas.cards, {}, -1, 1, true, true, excludedRows).total;
        const allowed = allowedRows === undefined ? undefined : new Set(allowedRows);
        const excluded = new Set(excludedRows);
        let monsters = 0;
        for (const row of summary.monsters) if ((!allowed || allowed.has(row)) && !excluded.has(row)) monsters++;
        if (monsters > total) throw new Error('atlas taxonomy changed during counting');
        if (monsters) builder.add(atlasAssignment(assignment, assignment.id, true), monsters);
        if (total > monsters) builder.add(assignment, total - monsters);
      }
    }
  }
  return builder.result();
}
