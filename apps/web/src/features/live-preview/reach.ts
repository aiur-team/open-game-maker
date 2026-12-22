/// <reference types="vite/client" />

import { apiOrigin, assetOrigin } from '../../lib/api/origin';
import { localNetworkQuestion } from './local-network';

const TIMEOUT_MS = 5_000;
const RETRY_MS = 1_000;

/**
 * Whether this device gets an answer from the servers that a preview's frame loads from (#3724). The app's pages come
 * from another server, so a phone can show a card whose game it cannot reach. The answer itself stays unreadable and
 * the request carries no cookie: any answer at all means the server is there. Where Chrome holds the requests back
 * until its user allows them, the answer is that question (#3901), and `onAnswer` says when it is worth asking again.
 */
export async function reachPreviewServers(onAnswer?: () => void): Promise<boolean | 'prompt' | 'denied'> {
  /* An isolated page may not read other sites, and being offline says nothing about the servers. */
  if (globalThis.crossOriginIsolated || navigator.onLine === false) return true;
  const question = await localNetworkQuestion(onAnswer);
  if (question) return question;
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
