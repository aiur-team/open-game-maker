import type { AddressInfo } from 'node:net';

import { serve } from '@hono/node-server';

import { FsBaseDocSource } from '../src/design/base-doc.js';
import { storePublishedDesigns } from '../src/published-design/store.js';

import { SESSION_SECRET } from './browser-system-env.js';
import { makeDeps } from './helpers.js';

type Deps = ReturnType<typeof makeDeps>;

/**
 * A server of the browser tests. It never closes a connection by itself: one that was busy for a while finds its idle
 * time over first and the request that came meanwhile second, and cuts the line (ECONNRESET) under a loaded test.
 */
export const openServer = (fetch: Parameters<typeof serve>[0]['fetch'], port = 0) =>
  serve({ fetch, hostname: '127.0.0.1', port, serverOptions: { keepAliveTimeout: 0 } });

export const listening = (server: ReturnType<typeof serve>) =>
  new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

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
    const server = openServer(fetch);
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { origin, close: () => closeServer(server) };
  },
  /** The studio does this every minute. Production opens a game only with the design it stored (#3723). */
  storePublishedDesigns: () => storePublishedDesigns(deps, new FsBaseDocSource(deps.config.gamesRoot)),
  saveDatabase: (file: string) => void deps.sqlite.prepare('VACUUM INTO ?').run(file),
  /** The secrets behind what a player already holds. Another API on the same data has to share them. */
  playerSecrets: () => ({
    OGM_SESSION_SECRET: SESSION_SECRET,
    OGM_PLAY_TOKEN_SECRET: deps.config.playTokenSecret ?? '',
  }),
});
