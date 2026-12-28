/** For the lists on the review page. The API itself waits up to 15 s for GitHub to name a task. */
export const REVIEW_LIST_MS = 20_000;

/** Bound even a request whose fetch or response body never settles after suspension. */
export async function withDeadline<T>(
  signal: AbortSignal | undefined,
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 10_000,
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort = () => {};
  try {
    return await Promise.race([
      request(controller.signal),
      new Promise<never>((_, reject) => {
        abort = () => {
          reject(signal?.reason);
          controller.abort(signal?.reason);
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
        timeout = setTimeout(() => {
          reject(new Error('Request timed out'));
          controller.abort();
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}
