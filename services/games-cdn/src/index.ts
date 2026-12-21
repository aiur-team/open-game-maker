import { verifyPlayToken } from './token.js';

export { verifyPlayToken, type PlayClaims } from './token.js';

/** The slice of the Workers R2 binding this Worker uses. */
export type BucketObject = {
  body: ReadableStream<Uint8Array>;
  size: number;
  httpMetadata?: { contentType?: string };
  text(): Promise<string>;
};
export type Bucket = { get(key: string): Promise<BucketObject | null> };
export type Env = { BUCKET: Bucket; PLAY_TOKEN_SECRET: string; APP_ORIGINS: string };

/** Written by the publish step (packages/asset-cdn/src/frame.ts). */
type BuildRef = {
  gameId: string;
  buildId: string;
  manifest: string;
  entry?: string;
  runtime?: string;
  public: boolean;
};

const PATH = /^\/g\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/(index\.html|[0-9a-f]{64}\.[a-z0-9]{1,12})$/u;
const CACHE_LIMIT = 512;

// Per isolate. Refs and manifests are immutable per build, so a hit never goes stale.
// ponytail: a game made private after publish keeps its old `public` ref until it publishes again; upgrade by having
// the API rewrite the ref on a visibility change.
const refs = new Map<string, BuildRef>();
const manifests = new Map<string, ReadonlySet<string>>();

function remember<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, value);
  return value;
}

async function refKey(gameId: string, buildId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ogm-build-ref\n${gameId}\n${buildId}`),
  );
  return `${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}.ref`;
}

async function loadRef(bucket: Bucket, gameId: string, buildId: string): Promise<BuildRef | null> {
  const key = await refKey(gameId, buildId);
  const cached = refs.get(key);
  if (cached) return cached;
  const object = await bucket.get(key);
  if (!object) return null;
  let ref: BuildRef;
  try {
    ref = JSON.parse(await object.text()) as BuildRef;
  } catch {
    return null;
  }
  // A ref is only trusted for the build it names.
  if (ref.gameId !== gameId || ref.buildId !== buildId || typeof ref.manifest !== 'string') return null;
  return remember(refs, key, ref);
}

async function loadManifest(bucket: Bucket, key: string): Promise<ReadonlySet<string>> {
  const cached = manifests.get(key);
  if (cached) return cached;
  const object = await bucket.get(key);
  if (!object) return new Set();
  try {
    const { entries } = JSON.parse(await object.text()) as { entries: { key: string }[] };
    return remember(manifests, key, new Set(entries.map((entry) => entry.key)));
  } catch {
    return new Set();
  }
}

const refusal = (status: 403 | 404 | 405) =>
  new Response(status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Method Not Allowed', {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  });

/** The entry gets the games host's bootstrap policy (frame-bootstrap.ts), with the runtime named by its full URL. */
function entryHeaders(runtimeUrl: string, appOrigins: string): HeadersInit {
  return {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': [
      "default-src 'none'",
      `script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' ${runtimeUrl}`,
      "style-src blob: 'unsafe-inline'",
      'img-src blob: data:',
      'media-src blob:',
      'font-src blob:',
      'worker-src blob:',
      'connect-src blob: data:',
      `frame-ancestors ${appOrigins.trim() || "'none'"}`,
      'sandbox allow-scripts allow-pointer-lock',
      "form-action 'none'",
      "base-uri 'none'",
      "object-src 'none'",
    ].join('; '),
    'Content-Type': 'text/html; charset=utf-8',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}

async function serve(bucket: Bucket, key: string, head: boolean, headers: HeadersInit): Promise<Response> {
  const object = await bucket.get(key);
  if (!object) return refusal(404);
  const response = new Headers(headers);
  if (!response.has('Content-Type'))
    response.set('Content-Type', object.httpMetadata?.contentType ?? 'application/octet-stream');
  response.set('Content-Length', String(object.size));
  if (head) await object.body.cancel();
  return new Response(head ? null : object.body, { status: 200, headers: response });
}

/**
 * `/g/<game>/<build>/index.html` is the build's entry; `/g/<game>/<build>/<sha256>.<ext>` is its runtime or one of its
 * manifest's objects. A private build needs `?t=<play token>` for that game and build; a public one needs none.
 */
export async function handle(
  request: Request,
  env: Env,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return refusal(405);
  const head = request.method === 'HEAD';
  const url = new URL(request.url);
  const match = PATH.exec(url.pathname);
  if (!match) return refusal(404);
  const [, gameId, buildId, name] = match as unknown as [string, string, string, string];
  const ref = await loadRef(env.BUCKET, gameId, buildId);
  if (!ref) return refusal(404);
  const token = url.searchParams.get('t');
  const claims = token ? await verifyPlayToken(token, env.PLAY_TOKEN_SECRET, nowSeconds) : null;
  if (token && (!claims || claims.g !== gameId || claims.v !== buildId)) return refusal(403);
  const allowed = claims !== null || ref.public === true;
  const immutable = {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `${ref.public ? 'public' : 'private'}, max-age=31536000, immutable`,
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (name === 'index.html') {
    if (!allowed) return refusal(403);
    if (!ref.entry || !ref.runtime) return refusal(404);
    const runtimeUrl = `${url.origin}/g/${gameId}/${buildId}/${ref.runtime}`;
    return serve(env.BUCKET, ref.entry, head, entryHeaders(runtimeUrl, env.APP_ORIGINS));
  }
  // The runtime is shared platform code, loaded by the entry's script tag, which cannot carry the token.
  if (name === ref.runtime)
    return serve(env.BUCKET, name, head, { ...immutable, 'Cache-Control': 'public, max-age=31536000, immutable' });
  if (!allowed) return refusal(403);
  if (!(await loadManifest(env.BUCKET, ref.manifest)).has(name)) return refusal(404);
  return serve(env.BUCKET, name, head, immutable);
}

export default { fetch: (request: Request, env: Env) => handle(request, env) };
