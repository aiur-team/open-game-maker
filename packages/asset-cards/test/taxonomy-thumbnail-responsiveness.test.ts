import { expect, it } from 'vitest';
import type { CatalogIndex } from '../src/catalog.js';
import { taxonomyThumbnailEligibility } from '../src/taxonomy-thumbnail-eligibility.js';

it('yields to other work while checking a large number of catalogue thumbnail contributors', async () => {
  let yielded = false;
  let lookups = 0;
  setImmediate(() => {
    yielded = true;
  });
  const catalog = {
    assets: [],
    packs: [],
    snapshot: {
      asset: () => {
        lookups++;
        return undefined;
      },
      isCurrent: () => true,
    },
  } as unknown as CatalogIndex;
  const assetIds = Array.from({ length: 257 }, (_, index) => `asset-${index}`);
  await taxonomyThumbnailEligibility(catalog, [{ assetIds }]);
  expect(yielded).toBe(true);
  lookups = 0;
  const controller = new AbortController();
  setImmediate(() => controller.abort());
  await expect(taxonomyThumbnailEligibility(catalog, [{ assetIds }], controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(lookups).toBeLessThan(assetIds.length);
  await expect(taxonomyThumbnailEligibility(catalog, [], controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
});
