import { fetchPreview, isCodeLookup, matchPreview, rewritePreviewResponse, type EdgeCache } from './preview.js';

export type Env = {
  /** The uploaded build. */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** The one origin /api and /auth go to: OGM_API_PROXY_ORIGIN in web.env. */
  API_ORIGIN: string;
};

const PROXIED = /^\/(?:api|auth)\//u;

// Game bytes, media and blobs come from the asset origin (#3305); one that reaches this host fails loudly.
// Not all of `/blobs/`: a game may have that name, and its links start with it (#3969).
const BYTES = /^\/(?:blobs\/sha256|api\/v1\/artifacts\/(?:bytes|live-bytes|preview-bytes|media|blob))\//u;

// The folders public/_headers marks immutable. A stale tab that asks for a file of an older build must get a 404: the
// app page would run as code, and the browser would keep it for a year.
const HASHED = /^\/(?:assets|town-bake)\//u;

// The app's music, read in pieces as it plays (#4524). Static assets answer a range with the whole file, so this Worker
// cuts the asked bytes from it. Only these paths start it for a file (wrangler.toml run_worker_first).
const MUSIC = /^\/art\/music\//u;

/**
 * The asked bytes of a whole file: 206, or 416 past its end. A form this does not read, an end before its start, or an
 * If-Range for another version of the file gets the whole file, as a range request allows.
 */
export async function cut(range: string, whole: Response, ifRange: string | null = null): Promise<Response> {
  const asked = /^bytes=(\d*)-(\d*)$/u.exec(range.trim());
  if (!asked || asked[1] + asked[2] === '') return whole;
  if (asked[1] !== '' && asked[2] !== '' && Number(asked[2]) < Number(asked[1])) return whole;
  if (ifRange !== null && ifRange !== whole.headers.get('etag') && ifRange !== whole.headers.get('last-modified'))
    return whole;
  const bytes = await whole.arrayBuffer();
  const size = bytes.byteLength;
  const from = asked[1] === '' ? Math.max(0, size - Number(asked[2])) : Number(asked[1]);
  const to = asked[1] === '' || asked[2] === '' ? size - 1 : Math.min(Number(asked[2]), size - 1);
  const headers = new Headers(whole.headers);
  headers.set('Accept-Ranges', 'bytes');
  if (from > to) {
    // Nothing of the file: nobody keeps this answer.
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' },
    });
  }
  headers.set('Content-Range', `bytes ${from}-${to}/${size}`);
  headers.set('Content-Length', String(to - from + 1));
  return new Response(bytes.slice(from, to + 1), { status: 206, headers });
}

// Names a client could use to claim another address, host or scheme.
const FORWARDED = /^(?:forwarded|true-client-ip|x-real-ip|x-forwarded-.*|x-nf-.*|cf-.*)$/u;

const refusal = (status: 404 | 502, text: string) =>
  new Response(`${text}\n`, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
  });

/** The path as the API's router reads it, or undefined when an escape would make it a different path there. */
function decodedPath(pathname: string): string | undefined {
  try {
    const path = decodeURIComponent(pathname);
    return /[\\/]\.{1,2}(?:[\\/]|$)/u.test(path) ? undefined : path;
  } catch {
    return undefined;
  }
}

function proxy(request: Request, url: URL, apiOrigin: string): Promise<Response> {
  // Only the path and query come from the client; the origin is ours.
  const target = new URL(apiOrigin);
  target.pathname = url.pathname;
  target.search = url.search;

  // Cloudflare sets CF-Connecting-IP itself, whatever the client sent.
  const client = request.headers.get('cf-connecting-ip');
  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) if (FORWARDED.test(name)) headers.delete(name);
  if (client) {
    // The API reads this name first (services/api/src/auth/rate-limit.ts); hosts in between may rewrite the other.
    headers.set('x-nf-client-connection-ip', client);
    headers.set('x-forwarded-for', client);
  }
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.slice(0, -1));

  // The response goes back as it is: several Set-Cookie headers, redirects for the browser to follow, open streams.
  return fetch(target, {
    method: request.method,
    headers,
    body: request.body,
    redirect: 'manual',
    // Cloudflare caches some file extensions by default, even without a Cache-Control header.
    cache: 'no-store',
  }).catch(() => refusal(502, 'API unavailable'));
}

/** A browser opening the page. It never waits for a preview; message apps send no such header or name themselves. */
const isPerson = ({ headers }: Request): boolean =>
  headers.get('sec-fetch-mode') === 'navigate' &&
  !/bot|facebookexternalhit|preview|whatsapp|crawler|spider/iu.test(headers.get('user-agent') ?? '');

export async function handle(request: Request, env: Env, edge?: EdgeCache): Promise<Response> {
  const url = new URL(request.url);
  const path = decodedPath(url.pathname);
  if (path === undefined || BYTES.test(path)) return refusal(404, 'Not Found');
  if (PROXIED.test(url.pathname)) return proxy(request, url, env.API_ORIGIN);
  if (HASHED.test(path)) return refusal(404, 'Not Found');
  if (MUSIC.test(path) && (request.method === 'GET' || request.method === 'HEAD')) {
    const range = request.headers.get('range');
    if (!range) return env.ASSETS.fetch(request);
    const whole = await env.ASSETS.fetch(new Request(url, { method: 'GET' }));
    return whole.status === 200 ? cut(range, whole, request.headers.get('if-range')) : whole;
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    const lookup = isPerson(request) ? undefined : matchPreview(url);
    if (lookup) {
      const preview = await fetchPreview(lookup, request, url, env.API_ORIGIN, edge);
      if (preview) {
        const page = await env.ASSETS.fetch(new Request(new URL('/index.html', url), { method: 'GET' }));
        if (page.status === 200) {
          return rewritePreviewResponse(page, preview, url, isCodeLookup(lookup), request.method === 'HEAD');
        }
        return page;
      }
    }
  }
  // No file has this name, so it is a screen of the app.
  return env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
}

export default {
  fetch: (request: Request, env: Env, context?: { waitUntil(work: Promise<unknown>): void }) => {
    const edge: EdgeCache | undefined =
      context && typeof caches !== 'undefined' && 'default' in caches
        ? {
            cache: (caches as unknown as { default: Cache }).default,
            waitUntil: (work) => context.waitUntil(work),
          }
        : undefined;
    return handle(request, env, edge);
  },
};
