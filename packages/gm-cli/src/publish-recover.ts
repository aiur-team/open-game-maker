import type { request as send } from './publish-request.js';

/** What came of an upload whose answer was lost; null when the API does not know either. */
export async function recoverPublish(
  request: typeof send,
  url: string,
  token: string,
): Promise<{ status: number; body: string } | null> {
  // The request id identifies this exact publish, including a retry after a lost connection.
  const deadline = Date.now() + 20 * 60_000;
  do {
    const check = await request(url, {
      headers: { 'x-ogm-internal': token },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (check?.status !== 200) return null;
    try {
      const result = JSON.parse(check.body) as {
        state?: string;
        buildId?: string | null;
        publishResult?: string;
        skipReason?: string;
        failureReasons?: string[];
      };
      const jobId = url.slice(url.lastIndexOf('/') + 1);
      const { state, buildId, publishResult, skipReason, failureReasons: errors } = result;
      if (state === 'done' && buildId)
        return { status: 201, body: JSON.stringify({ buildId, jobId, publishResult, skipReason }) };
      // A lost connection must still show the gate's refusals (#1786).
      if (state === 'failed' && errors?.length)
        return { status: 422, body: JSON.stringify({ state, jobId, reason: 'auto_publish_failed', errors }) };
      if (!state || state === 'failed' || state === 'cancelled') return null;
    } catch {
      return null;
    }
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  } while (Date.now() < deadline);
  return null;
}
