/** Retry temporary server failures without retrying denied or missing assets. */
export async function fetchAsset(
  fetcher: typeof globalThis.fetch,
  input: RequestInfo | URL,
  init?: RequestInit,
  onRetry?: () => void,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetcher(input, init);
    if (response.status !== 503 || attempt === 2 || init?.signal?.aborted) return response;
    await response.body?.cancel();
    onRetry?.();
    await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
  }
}
