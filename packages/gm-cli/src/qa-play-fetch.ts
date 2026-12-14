export type BuildJsonResult =
  { value: unknown; error?: never; failure?: never } | { value?: never; error: string; failure: 'host' | 'artifact' };

/** Fetch a newly published build's JSON, allowing time for the host to expose it. */
export async function fetchBuildJson(
  url: URL,
  options: { fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void>; scopedRelease?: boolean } = {},
): Promise<BuildJsonResult> {
  const fetcher = options.fetcher ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let cause = 'no response';
  let failure: 'host' | 'artifact' = 'host';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetcher(url, {
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
        ...(options.scopedRelease ? { redirect: 'error' } : {}),
      });
      if (response.ok) {
        try {
          return { value: await response.json() };
        } catch (error) {
          failure = error instanceof SyntaxError ? 'artifact' : 'host';
          cause =
            error instanceof SyntaxError
              ? `invalid JSON: ${error.message}`
              : error instanceof Error
                ? `${error.name}: ${error.message}`
                : String(error);
        }
      } else {
        // A denied grant also returns 404. Only the scoped games host can attest that a file is missing.
        const confirmedMissing =
          options.scopedRelease &&
          response.status === 404 &&
          response.headers.get('x-ogm-artifact-status') === 'missing';
        failure =
          !confirmedMissing && ([401, 403, 404, 408, 425, 429].includes(response.status) || response.status >= 500)
            ? 'host'
            : 'artifact';
        cause = `HTTP ${response.status} ${response.statusText}`.trim();
      }
    } catch (error) {
      failure = 'host';
      cause = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
    if (attempt < 4) await sleep(1000 * 2 ** attempt);
  }
  return { error: `${url.pathname}: ${cause} after 5 attempts`, failure };
}

/** Allow extra wall time on a busy host, with a finite maximum. */
export function loadFactor(load: number, cores: number): number {
  return Math.max(1, Math.min(2, load / Math.max(1, cores)));
}
