export type AuthorizationRequest = {
  gameId?: string;
  buildId?: string;
  blob?: string;
  grant?: string;
  preview?: string;
  /** A card media URL's token, with the file it asks for. */
  media?: string;
  file?: string;
};

export type AuthorizationResult = {
  allowed: boolean;
  cacheable?: boolean;
  previewAccessId?: string;
  selectedCardBlob?: boolean;
};

/** Fail closed when the API cannot give an unambiguous authorization result. */
export async function checkAuthorizationApi(
  origin: string,
  request: object,
  fetcher: typeof fetch = fetch,
  retryDelayMs = 250,
): Promise<AuthorizationResult> {
  /* One slow API call on a loaded host turned a game's script or stylesheet into a text/plain 503 that the browser never
   * retries, so the game failed to boot with a MIME error (#1782, 2026-12-05). A timeout, network error or 5xx gets one
   * more try after a short pause; a denial or other answer is never retried. */
  let response: Response | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt === 1) {
      await response?.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
    try {
      response = await fetcher(new URL('/api/v1/artifacts/authorize', origin), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
    } catch (error) {
      if (attempt === 1) throw error;
      continue;
    }
    if (response.status < 500) break;
  }
  if (!response?.ok) throw new Error('authorization service unavailable');
  const result: unknown = await response.json();
  if (typeof result !== 'object' || result === null || typeof Reflect.get(result, 'allowed') !== 'boolean')
    throw new Error('authorization response invalid');
  return result as AuthorizationResult;
}
