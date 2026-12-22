import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getPlatformProxy } from 'wrangler';

import { CONTENT_TYPES } from '../../../packages/asset-cdn/src/content-types.js';
import { runWorker } from '../../app-worker/test/local-worker.js';

const root = fileURLToPath(new URL('..', import.meta.url));

type LocalBucket = {
  put(key: string, bytes: Uint8Array, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
};

/** The games Worker in the local Workers runtime, over a local R2 bucket with `objects` in it, as publish stores them. */
export const startLocalGamesWorker = (options: {
  objects: Iterable<readonly [key: string, bytes: Uint8Array]>;
  secret: string;
  appOrigins: string;
}) =>
  runWorker(root, ['--var', `APP_ORIGINS:${options.appOrigins}`], async (scratch, configPath) => {
    await writeFile(join(scratch, '.dev.vars'), `PLAY_TOKEN_SECRET=${options.secret}\n`);
    const { env, dispose } = await getPlatformProxy<{ BUCKET: LocalBucket }>({
      configPath,
      persist: { path: join(scratch, 'v3') },
    });
    for (const [key, bytes] of options.objects) {
      const contentType = CONTENT_TYPES[key.split('.')[1]!] ?? 'application/octet-stream';
      await env.BUCKET.put(key, bytes, { httpMetadata: { contentType } });
    }
    await dispose();
  });
