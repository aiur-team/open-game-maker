/// <reference types="vite/client" />

import { apiOrigin, assetOrigin } from '../../lib/api/origin';
import { localNetworkQuestion } from './local-network';

/* Two of these and one pause stay under the 10 seconds in which a card says why (#3872). */
const TIMEOUT_MS = 4_000;
const RETRY_MS = 1_000;
/* Chrome refuses a wrong guess at once, so a probe that is still waiting after this is not about to ask anything. */
const PROBE_HEAD_START_MS = 500;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Whether this device gets an answer from the servers that a preview's frame loads from (#3724). The app's pages come
 * from another server, so a phone can show a card whose game it cannot reach. The answer itself stays unreadable and
 * the request carries no cookie: any answer at all means the server is there. Where Chrome holds the requests back
 * until its user allows them, the answer is that question (#3901), and `onAnswer` says when it is worth asking again.
 */
export async function reachPreviewServers(onAnswer?: () => void): Promise<boolean | 'prompt' | 'denied'> {
  /* An isolated page may not read other sites, and being offline says nothing about the servers. */
  if (globalThis.crossOriginIsolated || navigator.onLine === false) return true;
  let mayAsk = false;
  const question = localNetworkQuestion(onAnswer, () => (mayAsk = true));
  /* A silent server holds the probe for seconds. The check then starts beside it, not after it (#3872). */
  const waiting = await Promise.race([question.then(() => false), pause(PROBE_HEAD_START_MS).then(() => true)]);
  if (!waiting || mayAsk) {
    const asked = await question;
    if (asked) return asked;
  }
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
  const reached = answered().then(async (first) => {
    if (first) return true;
    await pause(RETRY_MS);
    return answered();
  });
  return (await question) ?? reached;
}
