import process from 'node:process';

import { CATALOG_SEARCH_BUSY_EXIT, CatalogSearchBusyError, withFullCatalogSearchLock } from './catalog-search-lock.js';

/** Detached entry for a search's background refresh: rebuild and save the catalogue snapshot, then exit (#2448). */
try {
  const root = process.argv[2]!;
  await withFullCatalogSearchLock(root, async () => {
    const { refreshCatalogSnapshot } = await import('./catalog-snapshot.js');
    await refreshCatalogSnapshot(root, Number(process.argv[3]));
  });
} catch (error) {
  if (!(error instanceof CatalogSearchBusyError)) throw error;
  process.exitCode = CATALOG_SEARCH_BUSY_EXIT;
}
