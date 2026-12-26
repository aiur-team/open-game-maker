import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';

const pending = new Map<string, Promise<boolean>>();

/**
 * Coalesce a burst of tiles but never cache a capability across requests or service restarts. Without a configured
 * commit service there is nothing to ask, so no private tile is served.
 */
export function supportsPrivateTiles(baseUrl: string | undefined, token: string | undefined): Promise<boolean> {
  if (!baseUrl || !token) return Promise.resolve(false);
  const key = `${baseUrl}\0${token}`;
  const prior = pending.get(key);
  if (prior) return prior;
  const request = (async () => {
    try {
      const url = new URL('/internal/catalogue/capabilities', baseUrl);
      if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) return false;
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) return false;
      const body: unknown = await response.json();
      return (
        typeof body === 'object' &&
        body !== null &&
        'privateTileMarker' in body &&
        body.privateTileMarker === PRIVATE_CATALOGUE_TILE_MARKER
      );
    } catch {
      return false;
    }
  })();
  pending.set(key, request);
  void request.finally(() => {
    if (pending.get(key) === request) pending.delete(key);
  });
  return request;
}
