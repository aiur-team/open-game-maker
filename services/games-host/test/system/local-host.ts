import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

import { serve } from '@hono/node-server';

import { createApp } from '../../src/server.js';

/** Serve a temporary games root with every artifact authorized, for the local New Game system test. */
export async function startLocalGamesHost(root: string, appOrigin: string) {
  const server = serve({
    fetch: createApp({
      appOrigin,
      root,
      version: 'system-test',
      workerScript: fileURLToPath(new URL('../../../../packages/host/dist/game-cache.js', import.meta.url)),
      frameRuntimeSource: readFileSync(
        new URL('../../../../packages/host/dist/frame-runtime.bundle.js', import.meta.url),
        'utf8',
      ),
      artifactProofSecret: 'test-artifact-proof-secret',
      requireGameGrants: true,
      authorize: async () => true,
    }).fetch,
    hostname: '127.0.0.1',
    port: 0,
  });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
