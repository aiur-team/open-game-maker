import { qaNetworkReason } from './qa-deployment.js';

const THREAD_PATH = '/api/v1/me/executor/thread';

/** A check that could not run here: `gm` exits 3 and ogm-qa-mvp reports the row unchecked, never failed. */
export class CheckUnavailable extends Error {}

/**
 * The Executor thread is instance-owner only, and the shared preview's owner is not the QA account (#3458). The API
 * refuses such a session (403) and the chat bar never mounts, so stop before the browser instead of timing out on it.
 */
export async function requireExecutorThread(
  origin: string,
  qa: Record<string, string | undefined>,
  request: typeof fetch = fetch,
): Promise<void> {
  const response = await request(`${origin}${THREAD_PATH}`, {
    headers: { cookie: `${qa.OGM_QA_SESSION_COOKIE_NAME}=${qa.OGM_QA_SESSION_COOKIE}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  }).catch((error: unknown) => {
    throw new Error(`could not reach the Executor thread (${qaNetworkReason(error)})`, { cause: error });
  });
  if (response.status === 403)
    throw new CheckUnavailable('unchecked: the QA session does not own this instance (Executor thread 403)');
  if (!response.ok) throw new Error(`Executor thread returned ${response.status}`);
}
