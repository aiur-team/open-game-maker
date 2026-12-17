/** Describe a network failure without including a request URL, headers or credentials. */
export function qaNetworkReason(error: unknown): string {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  if (cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string') {
    if (/^[A-Z0-9_]+$/u.test(cause.code)) return cause.code;
  }
  return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
}

/** Read the full commit from the running web deployment, bypassing a stale cache. */
export async function webDeploymentSha(origin: string, request: typeof fetch = fetch): Promise<string> {
  const response = await request(`${origin}/ogm-build.json`, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(60_000),
  }).catch((error: unknown) => {
    throw new Error(`could not read the web deployment marker (${qaNetworkReason(error)})`, { cause: error });
  });
  if (!response.ok) throw new Error(`deployment marker returned ${response.status}`);
  const marker: unknown = await response.json().catch(() => undefined);
  if (
    !marker ||
    typeof marker !== 'object' ||
    !('sha' in marker) ||
    typeof marker.sha !== 'string' ||
    !/^[0-9a-f]{40}$/u.test(marker.sha)
  ) {
    throw new Error('invalid deployment marker');
  }
  return marker.sha;
}
