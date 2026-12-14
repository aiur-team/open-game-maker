import type { CatalogAsset } from './catalog.js';

export const CATALOG_RIGHTS = ['cc0', 'credit', 'in-game', 'no-ai'] as const;
export type CatalogRightsFilter = (typeof CATALOG_RIGHTS)[number];

/** Filter on effective permissions, not vendor names or inferred licence text. */
export function matchesCatalogRights(asset: CatalogAsset, filter: CatalogRightsFilter | undefined): boolean {
  if (!filter) return true;
  switch (filter) {
    case 'cc0':
      return asset.license.toUpperCase().startsWith('CC0');
    case 'credit':
      return Boolean(asset.rights.attribution);
    case 'in-game':
      return asset.rights.uses.includes('in-game');
    case 'no-ai':
      return !asset.rights.uses.includes('style-reference') && !asset.rights.uses.includes('vision-input');
  }
}
