import { realpath } from 'node:fs/promises';

import { atlasDatabasePath, warmAtlasCounts } from '@ogm/asset-cards';
import { loadEnv } from '@ogm/config';

import { catalogCache } from './cache.js';

const env = loadEnv('api', { OGM_ASSETS_ROOT: { kind: 'path', required: false } });
const cachedCatalog = catalogCache(env.OGM_ASSETS_ROOT);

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

// Open the published catalogue and warm Atlas counts during startup. The API leaves both files untouched.
void cachedCatalog();
if (env.OGM_ASSETS_ROOT) {
  void realpath(env.OGM_ASSETS_ROOT)
    .then(async (root) => {
      const atlas = atlasDatabasePath(root);
      if ((await realpath(atlas)) === atlas) warmAtlasCounts(atlas, false);
    })
    .catch(() => undefined);
}
