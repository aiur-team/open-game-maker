import { ATLAS_PACK } from './atlas.js';
import { atlasRow } from './catalog-ids.js';
import type { CatalogTaxonomyOptions } from './catalog-taxonomy-tree.js';

/** One definition of game scope for the counted tree and its paginated leaves. */
export function taxonomyScope(options: CatalogTaxonomyOptions) {
  const { allowedIds, allowedPacks, excludedIds, dislikedIds, all, state } = options;
  const scoped = !all && (allowedIds !== undefined || allowedPacks !== undefined);
  const ids = new Set(allowedIds ?? []);
  const packs = new Set(allowedPacks ?? []);
  const excluded = new Set(excludedIds ?? []);
  const disliked = new Set(dislikedIds ?? []);
  const isAllowed = (id: string, pack: string) => !excluded.has(id) && (ids.has(id) || packs.has(pack));
  const isDisliked = (id: string, pack: string) => !isAllowed(id, pack) && disliked.has(id);

  return {
    includes(id: string, pack: string) {
      const allowed = isAllowed(id, pack);
      const negative = isDisliked(id, pack);
      return !(
        (scoped && !allowed) ||
        (state === 'allowed' && !allowed) ||
        (state === 'disliked' && !negative) ||
        (state === 'not-yet' && (allowed || negative))
      );
    },
    atlasRows(): { allowedRows?: number[]; excludedRows: number[] } {
      const rows = (values: Iterable<string>) =>
        [...values].map(atlasRow).filter((row): row is number => row !== undefined);
      let allowedRows: number[] | undefined;
      let excludedRows: number[] = [];
      if (scoped && state && state !== 'allowed') return { allowedRows: [], excludedRows };
      if (scoped || state === 'allowed') {
        allowedRows = packs.has(ATLAS_PACK) ? undefined : rows(ids);
        excludedRows = rows(excluded);
      } else if (state === 'disliked') {
        allowedRows = rows([...disliked].filter((id) => isDisliked(id, ATLAS_PACK)));
      } else if (state === 'not-yet') {
        if (packs.has(ATLAS_PACK)) {
          allowedRows = rows([...excluded].filter((id) => !isDisliked(id, ATLAS_PACK)));
        } else {
          excludedRows = rows(
            [...new Set([...ids, ...disliked])].filter((id) => isAllowed(id, ATLAS_PACK) || isDisliked(id, ATLAS_PACK)),
          );
        }
      }
      return { allowedRows, excludedRows };
    },
  };
}
