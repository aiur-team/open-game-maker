/// <reference types="vite/client" />

import { apiOrigin, assetOrigin } from '../../lib/api/origin';

const TIMEOUT_MS = 5_000;
const RETRY_MS = 1_000;

/**
 * Whether this device gets an answer from the servers that a preview's frame loads from (#3724). The app's pages come
 * from another server, so a phone can show a card whose game it cannot reach. The answer itself stays unreadable and
 * the request carries no cookie: any answer at all means the server is there.
 */
export async function reachPreviewServers(): Promise<boolean> {
  /* An isolated page may not read other sites, and being offline says nothing about the servers. */
  if (globalThis.crossOriginIsolated || navigator.onLine === false) return true;
  const servers = [import.meta.env.VITE_GAMES_ORIGIN, assetOrigin || apiOrigin].filter(Boolean);
  const answered = () =>
    Promise.all(
      servers.map((origin) =>
        fetch(new URL('/healthz', origin), {
          mode: 'no-cors',
          credentials: 'omit',
          cache: 'no-store',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        }),
      ),
    ).then(
      () => true,
      () => false,
    );
  if (await answered()) return true;
  await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  return answered();
}
