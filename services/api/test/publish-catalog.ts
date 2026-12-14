import { buildIndex, loadCatalog, writeCatalogSnapshot, type CardIndex } from '@ogm/asset-cards';

/** The test plays the writer's role before exercising the read-only API. */
export async function publishCatalog(root: string, existing?: CardIndex): Promise<void> {
  const started = Date.now();
  const index = existing ?? (await buildIndex(root));
  await writeCatalogSnapshot(root, await loadCatalog(root, index), index, started);
}
