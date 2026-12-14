import { createHash } from 'node:crypto';

import { ATLAS_PACK, isAtlasSpriteId, searchAtlasPage } from './atlas.js';
import { atlasAssignment, atlasRevision, atlasSummary } from './atlas-taxonomy.js';
import { atlasMonsterSubset } from './atlas-batch.js';
import { atlasRow } from './catalog-ids.js';
import { toCatalogAsset, type CatalogAsset } from './catalog.js';
import type { CatalogSource } from './catalog-snapshot.js';
import { catalogAssetVisible } from './catalog-state.js';
import { catalogTaxonomy } from './catalog-taxonomy.js';
import { atlasTaxonomy, taxonomyAtlas, taxonomyPackSets } from './catalog-taxonomy-data.js';
import { styleFamiliesRevision } from './families.js';
import { taxonomyAssetIndex } from './catalog-taxonomy-index.js';
import { taxonomyScope } from './catalog-taxonomy-scope.js';
import type { CatalogTaxonomyOptions } from './catalog-taxonomy-tree.js';
import type { TaxonomyAssignment } from './taxonomy.js';

export type TaxonomyBranch = {
  type: 'visual' | 'audio' | 'other';
  pack: string;
  look?: string;
  family?: string;
  content?: string;
  audioKind?: string;
  audioStyle?: string;
};
export type TaxonomyPageAsset = CatalogAsset & { taxonomy: TaxonomyAssignment };
type Cursor = { version: 1; signature: string; phase: 'regular' | 'atlas'; after: number };

export class TaxonomyCursorExpired extends Error {}

function cursorValue(cursor: string, signature: string): Cursor {
  try {
    if (cursor.length > 1000) throw new Error('invalid cursor');
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Cursor;
    if (
      value.version !== 1 ||
      value.signature !== signature ||
      !['regular', 'atlas'].includes(value.phase) ||
      !Number.isSafeInteger(value.after) ||
      value.after < (value.phase === 'atlas' ? -1 : 0)
    )
      throw new Error('invalid cursor');
    return value;
  } catch {
    throw new TaxonomyCursorExpired('taxonomy cursor expired');
  }
}

function matches(item: TaxonomyAssignment, branch: TaxonomyBranch, options: CatalogTaxonomyOptions): boolean {
  return (
    item.type === branch.type &&
    item.pack === branch.pack &&
    (branch.look === undefined || (item.look ?? 'unknown') === branch.look) &&
    (branch.family === undefined || (item.family ?? 'unknown') === branch.family) &&
    (branch.content === undefined || (item.content ?? 'unknown') === branch.content) &&
    (branch.audioKind === undefined || (item.audioKind ?? 'unknown') === branch.audioKind) &&
    (branch.audioStyle === undefined ||
      (item.audioStyles.length ? item.audioStyles.includes(branch.audioStyle) : branch.audioStyle === 'unknown')) &&
    (!options.view || item.views.includes(options.view)) &&
    (!options.camera || item.cameras.includes(options.camera)) &&
    (!options.license || item.license === options.license)
  );
}

/** Page the assets below one counted pack branch without materializing the lazy atlas. */
export async function catalogTaxonomyPage(
  index: CatalogSource,
  options: CatalogTaxonomyOptions,
  branch: TaxonomyBranch,
  limit: number,
  cursor?: string,
): Promise<{ assets: TaxonomyPageAsset[]; nextCursor: string | null }> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('invalid page size');
  const sorted = (values: readonly string[] | undefined) => (values ? [...new Set(values)].sort() : undefined);
  const signature = createHash('sha256')
    .update(
      JSON.stringify({
        generation: index.generation,
        length: index.assets.length,
        atlas: index.atlas ? atlasRevision(index.atlas.root) : undefined,
        families: styleFamiliesRevision(),
        branch,
        ...options,
        allowedIds: sorted(options.allowedIds),
        allowedPacks: sorted(options.allowedPacks),
        excludedIds: sorted(options.excludedIds),
        dislikedIds: sorted(options.dislikedIds),
      }),
    )
    .digest('hex');
  const initial = cursor
    ? cursorValue(cursor, signature)
    : { version: 1 as const, signature, phase: 'regular' as const, after: 0 };
  const next = (phase: Cursor['phase'], after: number) =>
    Buffer.from(JSON.stringify({ version: 1, signature, phase, after })).toString('base64url');
  const scope = taxonomyScope(options);
  const sets = taxonomyPackSets();
  const assets: TaxonomyPageAsset[] = [];
  const atlas = taxonomyAtlas(index);

  if (initial.phase === 'regular') {
    const candidates = index.snapshot
      ? index.snapshot.rows(branch.pack, initial.after)
      : regularRows((await taxonomyAssetIndex(index.assets)).byPack.get(branch.pack) ?? [], initial.after);
    let offset = initial.after;
    for (const { asset, full } of candidates) {
      const position = offset++;
      if (position % 512 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      if (asset.cardType === 'collection' || !catalogAssetVisible(asset) || asset.pack.id !== branch.pack) continue;
      if (atlas && isAtlasSpriteId(asset.id)) continue;
      if (!scope.includes(asset.id, asset.pack.id)) continue;
      const taxonomy = catalogTaxonomy(asset, sets);
      if (!matches(taxonomy, branch, options)) continue;
      if (assets.length === limit) return { assets, nextCursor: next('regular', position) };
      assets.push({ ...full(), taxonomy });
    }
  }

  if (atlas && branch.pack === ATLAS_PACK) {
    const { collection, pack } = atlas;
    const base = atlasTaxonomy(collection, sets);
    if (matches(base, { ...branch, content: undefined }, options)) {
      const { allowedRows: scopedRows, excludedRows: scopedExclusions } = scope.atlasRows();
      if (scopedRows === undefined || scopedRows.length) {
        const summary =
          scopedRows !== undefined && scopedRows.length <= 1000
            ? { monsters: atlasMonsterSubset(atlas.root, scopedRows) }
            : await atlasSummary(atlas.root);
        const after = initial.phase === 'atlas' ? initial.after : -1;
        const remaining = limit - assets.length;
        let allowedRows = scopedRows;
        let excludedRows = scopedExclusions;
        let skipMonsters = false;
        if (branch.content === 'monsters') {
          const allowed = allowedRows === undefined ? undefined : new Set(allowedRows);
          const excluded = new Set(excludedRows);
          allowedRows = [...summary.monsters]
            .filter((row) => row > after && (!allowed || allowed.has(row)) && !excluded.has(row))
            .sort((a, b) => a - b)
            .slice(0, remaining + 1);
          excludedRows = [];
        } else if (branch.content === 'items') {
          if (allowedRows === undefined) skipMonsters = true;
          else allowedRows = allowedRows.filter((row) => !summary.monsters.has(row));
        } else if (branch.content !== undefined) allowedRows = [];
        if (allowedRows === undefined || allowedRows.length) {
          const pageCards: ReturnType<typeof searchAtlasPage>['cards'] = [];
          let position = after;
          const batchSize = remaining + 1;
          while (pageCards.length <= remaining) {
            const page = searchAtlasPage(
              atlas.root,
              atlas.cards,
              {},
              position,
              batchSize,
              true,
              false,
              allowedRows,
              excludedRows,
            );
            for (const card of page.cards) {
              if (!skipMonsters || !summary.monsters.has(atlasRow(card.id)!)) pageCards.push(card);
            }
            if (pageCards.length > remaining || page.cards.length < batchSize) break;
            position = atlasRow(page.cards[page.cards.length - 1]!.id)!;
            // Long runs of monster rows must not monopolize the API event loop.
            await new Promise<void>((resolve) => setImmediate(resolve));
          }
          for (const card of pageCards.slice(0, remaining)) {
            const row = atlasRow(card.id)!;
            assets.push({
              ...toCatalogAsset(card, 'sprite', pack, collection),
              usedIn: index.usedIn?.get(card.id) ?? [],
              taxonomy: atlasAssignment(base, card.id, summary.monsters.has(row)),
            });
          }
          if (pageCards.length > remaining) {
            const last = remaining ? atlasRow(pageCards[remaining - 1]!.id)! : after;
            return { assets, nextCursor: next('atlas', last) };
          }
        }
      }
    }
  }
  return { assets, nextCursor: null };
}

function* regularRows(assets: readonly CatalogAsset[], offset: number) {
  for (let at = offset; at < assets.length; at++) {
    const asset = assets[at]!;
    yield { asset, full: () => asset };
  }
}
