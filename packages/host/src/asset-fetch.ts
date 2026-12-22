import type { AssetRequestOptions, AssetResult } from './asset-client.js';
import type { ReportBytes } from './asset-opening.js';
import { withoutCacheWarmup } from './frame-cache-plan.js';
import { verifyIntegrity } from './module-source.js';

/** Who hears about the bytes of a request, by its abort signal. */
export type ProgressCallbacks = WeakMap<AbortSignal, ReportBytes>;

type AssetReader = { request(path: string, options: AssetRequestOptions): Promise<AssetResult> };

function supportedRange(value: string): boolean {
  if (value.length > 128) return false;
  const match = /^bytes=(\d*)-(\d*)$/u.exec(value);
  return (
    !!match &&
    !!(match[1] || match[2]) &&
    [match[1], match[2]].every((part) => !part || Number.isSafeInteger(Number(part)))
  );
}

function withResponseUrl(response: Response, url: string): Response {
  const clone = response.clone.bind(response);
  Object.defineProperties(response, {
    url: { value: url, configurable: true },
    clone: { value: () => withResponseUrl(clone(), url), configurable: true },
  });
  return response;
}

/** Route game fetches through a frame's authenticated asset channel. */
export function createAssetFetch(
  rootUrl: string,
  gameId: string,
  buildId: string,
  client: AssetReader,
  otherFetch: typeof fetch = globalThis.fetch.bind(globalThis),
  progressCallbacks?: ProgressCallbacks,
): typeof fetch {
  const root = new URL(rootUrl);
  if (
    !['http:', 'https:'].includes(root.protocol) ||
    !root.pathname.endsWith('/') ||
    root.search ||
    root.hash ||
    root.username ||
    root.password ||
    !/^[A-Za-z0-9_-]+$/u.test(gameId) ||
    !/^[A-Za-z0-9_-]+$/u.test(buildId)
  )
    throw new TypeError('invalid asset root');
  const publishedRoot = `/g/${gameId}/${buildId}/`;
  return async (input, init) => {
    const original = input instanceof Request ? input : new URL(String(input), root.href);
    const request = new Request(original, init);
    const url = new URL(request.url);
    if (url.protocol === 'blob:' || url.protocol === 'data:' || url.origin !== root.origin) return otherFetch(request);
    url.hash = '';
    let path: string | undefined;
    if (url.pathname.startsWith(root.pathname)) path = url.pathname.slice(root.pathname.length);
    else if (url.pathname.startsWith(publishedRoot)) path = url.pathname.slice(publishedRoot.length);
    else if (url.pathname.startsWith('/a/')) path = `a/${url.pathname.slice(3)}`;
    if (!path || (request.method !== 'GET' && request.method !== 'HEAD'))
      return withResponseUrl(new Response(null, { status: 404 }), url.href);
    if (request.signal.aborted) throw request.signal.reason;
    const requestedRange = request.method === 'GET' ? request.headers.get('range') : null;
    const range = requestedRange && supportedRange(requestedRange) ? requestedRange : null;
    const method = request.method;
    const onProgress = init?.signal ? progressCallbacks?.get(init.signal) : undefined;
    const result = await new Promise<AssetResult>((resolve, reject) => {
      const abort = () => reject(request.signal.reason);
      request.signal.addEventListener('abort', abort, { once: true });
      void client
        .request(path, {
          method,
          ...(range !== null ? { range } : {}),
          signal: request.signal,
          ...(onProgress ? { onProgress, onQueueProgress: () => onProgress() } : {}),
        })
        .then(resolve, reject)
        .finally(() => request.signal.removeEventListener('abort', abort));
    });
    if (method === 'GET' && result.status >= 200 && result.status < 300)
      await verifyIntegrity(result.body, request.integrity);
    if (request.signal.aborted) throw request.signal.reason;
    const headers = new Headers({ 'cache-control': 'no-store' });
    for (const name of ['content-length', 'content-range', 'accept-ranges', 'retry-after']) {
      const value = result.headers[name];
      if (value) headers.set(name, value);
    }
    const contentType = result.headers['x-ogm-asset-content-type'];
    if (contentType) headers.set('content-type', contentType);
    else if (result.status === 200 || result.status === 206) headers.set('content-type', 'application/octet-stream');
    const body =
      path === 'assets/cache-plan.json' &&
      method === 'GET' &&
      result.status === 200 &&
      !requestedRange &&
      !request.integrity
        ? withoutCacheWarmup(result.body)
        : result.body;
    if (body !== result.body) {
      headers.set('content-length', String(body.byteLength));
      headers.delete('accept-ranges');
    }
    return withResponseUrl(
      new Response(method === 'HEAD' || result.status >= 400 ? null : body, {
        status: result.status,
        headers,
      }),
      url.href,
    );
  };
}
