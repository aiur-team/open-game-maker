import { isAtlasSpriteId, searchAtlasPage } from './atlas.js';
import { atlasAssignment, atlasSummary } from './atlas-taxonomy.js';
import { atlasMonsterSubset } from './atlas-batch.js';
import { catalogTaxonomy } from './catalog-taxonomy.js';
import { atlasTaxonomy, taxonomyAtlas, taxonomyPackSets } from './catalog-taxonomy-data.js';
import { taxonomyScope } from './catalog-taxonomy-scope.js';
import { taxonomyAssetIndex } from './catalog-taxonomy-index.js';
import type { CatalogSource, PublishedCatalog } from './catalog-snapshot.js';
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
export async function catalogTaxonomyTree(index: CatalogSource, options: CatalogTaxonomyOptions = {}) {
  const { allowedIds, allowedPacks, excludedIds, dislikedIds, all, state, ...filters } = options;
  const scope = taxonomyScope({ allowedIds, allowedPacks, excludedIds, dislikedIds, all, state });
  const packSets = taxonomyPackSets();
  const builder = taxonomyTreeBuilder(filters);
  const scoped = !all && (allowedIds !== undefined || allowedPacks !== undefined);
  if (scoped && ((!allowedIds?.length && !allowedPacks?.length) || (state && state !== 'allowed')))
    return builder.result();
  let candidates = index.assets;
  if (scoped && !index.snapshot) {
    const lookup = await taxonomyAssetIndex(index.assets);
    const selected = new Set<CatalogSource['assets'][number]>();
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
  const atlas = taxonomyAtlas(index);
  const ordinary = index.snapshot
    ? publishedCandidates(index.snapshot, scoped ? (allowedPacks ?? []) : undefined, allowedIds)
    : candidates;
  let offset = 0;
  for (const asset of ordinary) {
    if (offset++ % 512 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    if (asset.cardType === 'collection' || !catalogAssetVisible(asset)) continue;
    if (atlas && isAtlasSpriteId(asset.id)) continue;
    if (!scope.includes(asset.id, asset.pack.id)) continue;
    if (filters.license && filters.license !== asset.license) continue;
    builder.add(catalogTaxonomy(asset, packSets));
  }
  if (atlas) {
    const assignment = atlasTaxonomy(atlas.collection, packSets);
    const { allowedRows, excludedRows } = scope.atlasRows();
    const matches =
      (!filters.view || assignment.views.includes(filters.view)) &&
      (!filters.camera || assignment.cameras.includes(filters.camera)) &&
      (!filters.license || assignment.license === filters.license);
    if (matches && (allowedRows === undefined || allowedRows.length)) {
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

function* publishedCandidates(
  snapshot: PublishedCatalog['snapshot'],
  packs: readonly string[] | undefined,
  ids: readonly string[] | undefined,
) {
  if (!packs) {
    for (const { asset } of snapshot.rows()) yield asset;
    return;
  }
  const selected = new Set(packs);
  for (const id of new Set(ids)) {
    const asset = snapshot.asset(id);
    if (asset && !selected.has(asset.pack.id)) yield asset;
  }
  for (const pack of selected) for (const { asset } of snapshot.rows(pack)) yield asset;
}
