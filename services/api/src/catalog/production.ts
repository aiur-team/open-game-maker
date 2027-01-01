import { realpath } from 'node:fs/promises';

import { atlasDatabasePath, warmAtlasCounts } from '@ogm/asset-cards';
import { loadEnv } from '@ogm/config';

import { catalogCache } from './cache.js';
import { warmThumbnailList } from './taxonomy-thumbnails.js';

const env = loadEnv('api', { OGM_ASSETS_ROOT: { kind: 'path', required: false } });
/** Waits for the catalogue however long it takes to open: for work whose result is kept. */
export const cachedCatalog = catalogCache(env.OGM_ASSETS_ROOT);

// Bound the request wait if the publication is on slow storage.
export async function productionCatalog() {
  let cancelTimer: (() => void) | undefined;
  try {
    return await Promise.race([
      cachedCatalog(),
      new Promise<undefined>((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        cancelTimer = () => clearTimeout(timer);
      }),
    ]);
  } finally {
    cancelTimer?.();
  }
}

// Open the published catalogue, ready its style list and warm Atlas counts at startup. All files stay untouched.
void cachedCatalog()
  .then((catalog) => (env.OGM_ASSETS_ROOT ? warmThumbnailList(env.OGM_ASSETS_ROOT, catalog) : undefined))
  .catch(() => {});
if (env.OGM_ASSETS_ROOT) {
  void realpath(env.OGM_ASSETS_ROOT)
    .then(async (root) => {
      const atlas = atlasDatabasePath(root);
      if ((await realpath(atlas)) === atlas) warmAtlasCounts(atlas, false);
    })
    .catch(() => undefined);
}
