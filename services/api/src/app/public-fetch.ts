// Funnel must use this listener, never the private API port. Do not use forwarded headers to
// distinguish traffic: the reverse proxy and local callers both connect from loopback.
import { sameSecret } from './internal-auth.js';

export function publicFetch(fetch: (request: Request) => Response | Promise<Response>, internalToken?: string) {
  return (request: Request): Response | Promise<Response> => {
    let path = new URL(request.url).pathname;
    try {
      // Treat encoded and double-encoded separators as separators before checking the first segment.
      for (let i = 0; i < 4 && /%[0-9a-f]{2}/iu.test(path); i++) path = decodeURIComponent(path);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (/%[0-9a-f]{2}/iu.test(path)) return new Response(null, { status: 400 });
    const segments: string[] = [];
    for (const part of path.replaceAll('\\', '/').split('/')) {
      if (part === '..') segments.pop();
      else if (part && part !== '.') segments.push(part);
    }
    if (segments[0]?.toLowerCase() === 'internal') return new Response(null, { status: 404 });
    const normalized = segments.map((part) => part.toLowerCase());
    if (
      normalized.slice(0, 4).join('/') === 'api/v1/reports/triage' ||
      normalized.slice(0, 2).join('/') === 'blobs/daemon'
    )
      return new Response(null, { status: 404 });
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const internalHeader = request.headers.get('x-ogm-internal');
    if (
      (bearer &&
        (bearer.startsWith('gmj1.') ||
          bearer.startsWith('ngc1.') ||
          (internalToken && sameSecret(bearer, internalToken)))) ||
      (internalHeader && internalToken && sameSecret(internalHeader, internalToken))
    )
      return new Response(null, { status: 403 });
    return fetch(request);
  };
}
