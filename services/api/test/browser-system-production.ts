import type { AddressInfo } from 'node:net';

import { serve } from '@hono/node-server';

import { SESSION_SECRET } from './browser-system-env.js';
import { makeDeps } from './helpers.js';

type Deps = ReturnType<typeof makeDeps>;

export async function closeServer(server: ReturnType<typeof serve> | undefined): Promise<void> {
  if (!server?.listening) return;
  const closed = new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  server.closeAllConnections();
  await closed;
}

/** What a switch to Railway puts behind the app (#3308): this system's data with the API's production role (#3310). */
export const browserSystemProduction = (
  deps: Deps,
  productionFetch: (deps: Deps) => Promise<Parameters<typeof serve>[0]['fetch']>,
) => ({
  async serveProduction() {
    const { sqlite, db, config } = deps;
    const fetch = await productionFetch({ ...makeDeps(), sqlite, db, config: { ...config } });
    const server = serve({ fetch, hostname: '127.0.0.1', port: 0 });
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { origin, close: () => closeServer(server) };
  },
  saveDatabase: (file: string) => void deps.sqlite.prepare('VACUUM INTO ?').run(file),
  /** The secrets behind what a player already holds. Another API on the same data has to share them. */
  playerSecrets: () => ({
    OGM_SESSION_SECRET: SESSION_SECRET,
    OGM_PLAY_TOKEN_SECRET: deps.config.playTokenSecret ?? '',
  }),
});
