import { FRAME_OBSERVER, FRAME_OBSERVER_FILE } from '../../games-host/src/frame-observer.js';
import { verifyPlayToken } from './token.js';

export { verifyPlayToken, type PlayClaims } from './token.js';

/** The slice of the Workers R2 binding this Worker uses. */
export type BucketObject = {
  body: ReadableStream<Uint8Array>;
  size: number;
  /** The part that `body` holds, when the request asked for one. */
  range?: { offset?: number; length?: number; suffix?: number };
  httpMetadata?: { contentType?: string };
  text(): Promise<string>;
};
export type Part = { offset: number; length: number };
export type Bucket = {
  get(key: string, options?: { range?: Headers | Part }): Promise<BucketObject | null>;
  head(key: string): Promise<{ size: number } | null>;
};
/** Cloudflare's cache at the edge the request came to, and how to go on after the answer. */
export type Edge = { cache: Pick<Cache, 'match' | 'put'>; waitUntil(work: Promise<unknown>): void };
export type Env = {
  BUCKET: Bucket;
  PLAY_TOKEN_SECRET: string;
  APP_ORIGINS: string;
  /** The studio's public API, for builds that are not in the bucket (#4795). Blank: those answer 404. */
  STUDIO_API_ORIGIN?: string;
};

/** Written by the publish step (packages/asset-cdn/src/frame.ts). */
type BuildRef = { gameId: string; buildId: string; files: string; entry: string };

const BUILD_PATH =
  /^\/g\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/(index\.html|files\.json|[0-9a-f]{64}\.[a-z0-9]{1,12})$/u;
const CARD_PATH = /^\/card\/([0-9a-f]{64}\.[a-z0-9]{1,12})$/u;
const CACHE_LIMIT = 512;
// A build uploaded again, with a newer runtime for example, gets a new ref.
const REF_SECONDS = 60;

/** A build's file list as this Worker serves it: its bytes, the hash the app asks with, and the objects it names. */
type List = { bytes: Uint8Array<ArrayBuffer>; hash: string; keys: ReadonlySet<string> };

// Per isolate. A file list is named by its hash, so it never goes stale.
const refs = new Map<string, { ref: BuildRef; until: number }>();
const lists = new Map<string, List>();

function remember<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, value);
  return value;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const refKey = async (gameId: string, buildId: string) =>
  `${await sha256(new TextEncoder().encode(`ogm-build-ref\n${gameId}\n${buildId}`))}.ref`;

/* A published build's own files never change. The one exception is the platform's observer script, which the games host
   puts into every frame: each build stored the one of the day it was uploaded, and every frame gets this Worker's instead,
   so a fix to it needs no new upload (#4535). The app still checks it by its hash. */
const observer = new TextEncoder().encode(FRAME_OBSERVER);
let observerKey: Promise<string> | undefined;
const currentObserver = () => (observerKey ??= sha256(observer).then((hash) => `${hash}.js`));

async function loadRef(bucket: Bucket, gameId: string, buildId: string, now: number): Promise<BuildRef | null> {
  const key = await refKey(gameId, buildId);
  const cached = refs.get(key);
  if (cached && cached.until > now) return cached.ref;
  const object = await bucket.get(key);
  if (!object) return null;
  let ref: BuildRef;
  try {
    ref = JSON.parse(await object.text()) as BuildRef;
  } catch {
    return null;
  }
  // A ref is only trusted for the build it names. One written before #3324 was finished names no file list.
  if (ref.gameId !== gameId || ref.buildId !== buildId || !ref.files || !ref.entry) return null;
  return remember(refs, key, { ref, until: now + REF_SECONDS }).ref;
}

/** A build's file list, with the current observer in it. The objects it names are the only ones its token opens. */
async function loadList(bucket: Bucket, key: string): Promise<List | null> {
  const cached = lists.get(key);
  if (cached) return cached;
  const object = await bucket.get(key);
  if (!object) return null;
  const list = JSON.parse(await object.text()) as { files: Record<string, { key: string; bytes: number }> };
  const stored = list.files[FRAME_OBSERVER_FILE];
  if (stored) list.files[FRAME_OBSERVER_FILE] = { ...stored, key: await currentObserver(), bytes: observer.length };
  // Written as publish writes it, so a build whose observer is the current one keeps its own hash.
  const bytes = new TextEncoder().encode(`${JSON.stringify(list)}\n`);
  // A frame that read the list before the Worker had the current observer still gets the build's own copy.
  const keys = new Set([...Object.values(list.files).map((file) => file.key), ...(stored ? [stored.key] : [])]);
  return remember(lists, key, { bytes, hash: await sha256(bytes), keys });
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

/** The entry gets the games host's bootstrap policy (frame-bootstrap.ts). */
function entryHeaders(appOrigins: string): Record<string, string> {
  return {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'",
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

/**
 * For files that only scripts read. This Worker shares the app's site, so a game's own page opened here by itself must
 * stay a download without an origin: as a document it could set the app's cookies or send requests with them.
 */
const fileHeaders = (cacheControl: string): Record<string, string> => ({
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': cacheControl,
  'Content-Disposition': 'attachment',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
});

const EXPOSED = 'Content-Range, Content-Length, Accept-Ranges';

/** Sets the length of what `object` holds, and its place in the file when the request asked for a part. */
function setPart(headers: Headers, object: BucketObject, asked: boolean): 200 | 206 {
  const offset = object.range?.offset ?? object.size - (object.range?.suffix ?? object.size);
  const length = object.range?.length ?? object.size - offset;
  headers.set('Content-Length', String(length));
  if (!asked || !object.range) return 200;
  headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
  return 206;
}

/** The one part of a file of `size` bytes that `range` asks for, `outside` for a part past its end, or null for none. */
function askedPart(range: string | null, size: number): Part | 'outside' | null {
  const match = range ? /^bytes=(\d*)-(\d*)$/u.exec(range) : null;
  if (!match || (!match[1] && !match[2])) return null;
  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return offset > end ? 'outside' : { offset, length: end - offset + 1 };
}

/** `request`, when given, may ask for a part: a build's files are read in parts, its loading track as it plays (#4416). */
async function serve(
  bucket: Bucket,
  key: string,
  head: boolean,
  headers: Record<string, string>,
  request?: Request,
): Promise<Response> {
  const range = (!head && request?.headers.get('range')) || null;
  // The part is checked against the length here, as games-host does, so that R2 only ever gets one it can cut.
  const stored = range ? await bucket.head(key) : null;
  if (range && !stored) return refusal(404);
  const part = stored ? askedPart(range, stored.size) : null;
  const response = new Headers(headers);
  if (request) {
    response.set('Accept-Ranges', 'bytes');
    response.set('Access-Control-Expose-Headers', EXPOSED);
  }
  if (part === 'outside') {
    response.set('Content-Range', `bytes */${stored!.size}`);
    return new Response(null, { status: 416, headers: response });
  }
  const object = await bucket.get(key, part ? { range: part } : undefined);
  if (!object) return refusal(404);
  if (!response.has('Content-Type'))
    response.set('Content-Type', object.httpMetadata?.contentType ?? 'application/octet-stream');
  // By default Cloudflare puts scripts of its own into pages, and one changed byte fails the app's hash check.
  if (response.get('Content-Type')!.startsWith('text/html'))
    response.set('Cache-Control', `${headers['Cache-Control']}, no-transform`);
  const status = setPart(response, object, part !== null);
  if (head) await object.body.cancel();
  return new Response(head ? null : object.body, { status, headers: response });
}

const CARD_CACHE = 'private, max-age=31536000, immutable';

/** Browsers keep a part of a file, such as the start of a trailer, only when the answer has an `ETag`. */
const cardHeaders = (key: string, object: BucketObject): Record<string, string> => ({
  ...fileHeaders('public, max-age=31536000, immutable'),
  'Accept-Ranges': 'bytes',
  // The app reads a loading track in parts and needs the whole length from the first one (#4416).
  'Access-Control-Expose-Headers': EXPOSED,
  ETag: `"${key.slice(0, 64)}"`,
  'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
});

/** The whole file, also after a request for a part: the cache cuts the parts out of it by itself. */
async function keepCard(bucket: Bucket, cache: Edge['cache'], key: string, kept: string): Promise<void> {
  const object = await bucket.get(key);
  if (!object) return;
  const headers = { ...cardHeaders(key, object), 'Content-Length': String(object.size) };
  await cache.put(kept, new Response(object.body, { headers }));
}

/**
 * `/card/<sha256>.<ext>`: a picture or the trailer of a game's card (#3723). Its pass opens this one file, is the same for
 * everybody who may see the card, and never changes, so that a browser can keep the file. The edge keeps it too, under an
 * address that this Worker answers to nobody, and it is asked only after the pass was checked. Safari plays a video only
 * from a server that sends it in parts.
 */
async function serveCard(request: Request, env: Env, key: string, now: number, edge?: Edge): Promise<Response> {
  const pass = new URL(request.url).searchParams.get('t') ?? '';
  const claims = await verifyPlayToken(pass, env.PLAY_TOKEN_SECRET, now);
  if (claims?.g !== 'card' || claims.v !== key) return refusal(403);
  const range = request.headers.get('range');
  const kept = new URL(`/kept-card/${key}`, request.url).href;
  if (edge && request.method === 'GET') {
    const hit = await edge.cache.match(new Request(kept, range ? { headers: { range } } : undefined));
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set('Cache-Control', CARD_CACHE);
      headers.set('Access-Control-Expose-Headers', EXPOSED); // entries kept before #4416 lack it
      headers.set('X-Ogm-Edge', 'hit');
      return new Response(hit.body, { status: hit.status, headers });
    }
    edge.waitUntil(keepCard(env.BUCKET, edge.cache, key, kept));
  }
  const asked = range !== null;
  const object = await env.BUCKET.get(key, asked ? { range: request.headers } : undefined);
  if (!object) return refusal(404);
  const headers = new Headers({
    ...cardHeaders(key, object),
    'Cache-Control': CARD_CACHE,
  });
  const status = setPart(headers, object, asked);
  const head = request.method === 'HEAD';
  if (head) await object.body.cancel();
  return new Response(head ? null : object.body, { status, headers });
}

/**
 * A build that nobody uploaded, such as one its maker edits before it is released (#4795): the studio has it, checks the
 * same token itself (services/api/src/build-files), and its answer gets this Worker's own headers.
 */
async function serveFromStudio(request: Request, env: Env, path: string, name: string): Promise<Response> {
  if (!env.STUDIO_API_ORIGIN) return refusal(404);
  const url = new URL(request.url);
  const address = new URL(`/api/v1/build-files/${path}`, env.STUDIO_API_ORIGIN);
  const have = url.searchParams.get('have');
  if (have) address.searchParams.set('have', have);
  // In a header, because an address ends up in logs.
  const headers = { 'x-ogm-play-token': url.searchParams.get('t') ?? '' };
  const answer = await fetch(address, { headers, redirect: 'manual' }).catch(() => null);
  if (answer?.status !== 200 && answer?.status !== 204) {
    await answer?.body?.cancel();
    return refusal(404);
  }
  const kept = name === 'index.html' || name === 'files.json' ? 'no-store' : 'private, max-age=31536000, immutable';
  const response = new Headers(name === 'index.html' ? entryHeaders(env.APP_ORIGINS) : fileHeaders(kept));
  if (!response.has('Content-Type'))
    response.set('Content-Type', answer.headers.get('content-type') ?? 'application/octet-stream');
  if (response.get('Content-Type')!.startsWith('text/html')) response.set('Cache-Control', `${kept}, no-transform`);
  if (request.method === 'HEAD') await answer.body?.cancel();
  return new Response(request.method === 'HEAD' ? null : answer.body, { status: answer.status, headers: response });
}

/**
 * Below `/g/<game>/<build>/`, `index.html` is the frame's entry, `files.json` says which object answers which path of
 * the build, and `<sha256>.<ext>` is one of those objects. All of it needs `?t=<play token>` for that game and build,
 * a listed game's too: its files hold paid packs, and the games host gives them to nobody without access either.
 */
export async function handle(
  request: Request,
  env: Env,
  nowSeconds = Math.floor(Date.now() / 1000),
  edge?: Edge,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return refusal(405);
  const head = request.method === 'HEAD';
  const url = new URL(request.url);
  const card = CARD_PATH.exec(url.pathname)?.[1];
  if (card) return serveCard(request, env, card, nowSeconds, edge);
  const match = BUILD_PATH.exec(url.pathname);
  if (!match) return refusal(404);
  const [, gameId, buildId, name] = match as unknown as [string, string, string, string];
  // Before anything is read, so that a refusal never tells whether the game, the build or the file exists.
  const claims = await verifyPlayToken(url.searchParams.get('t') ?? '', env.PLAY_TOKEN_SECRET, nowSeconds);
  if (!claims || claims.g !== gameId || claims.v !== buildId) return refusal(403);
  const ref = await loadRef(env.BUCKET, gameId, buildId, nowSeconds);
  if (!ref) return serveFromStudio(request, env, `${gameId}/${buildId}/${name}`, name);
  if (name === 'index.html') return serve(env.BUCKET, ref.entry, head, entryHeaders(env.APP_ORIGINS));
  const list = await loadList(env.BUCKET, ref.files);
  if (!list) return refusal(404);
  if (name === 'files.json') {
    // The app keeps the list it read last, and asks each time whether it is still the one.
    if (url.searchParams.get('have') === list.hash)
      return new Response(null, { status: 204, headers: fileHeaders('no-store') });
    const headers = { ...fileHeaders('no-store'), 'Content-Type': 'application/json' };
    return new Response(head ? null : list.bytes, {
      headers: { ...headers, 'Content-Length': String(list.bytes.length) },
    });
  }
  if (!list.keys.has(name)) return refusal(404);
  if (name === (await currentObserver())) {
    const headers = { ...fileHeaders('private, max-age=31536000, immutable'), 'Content-Type': 'text/javascript' };
    return new Response(head ? null : observer, { headers: { ...headers, 'Content-Length': String(observer.length) } });
  }
  return serve(env.BUCKET, name, head, fileHeaders('private, max-age=31536000, immutable'), request);
}

export default {
  fetch: (request: Request, env: Env, context: { waitUntil(work: Promise<unknown>): void }) =>
    handle(request, env, undefined, {
      cache: (caches as unknown as { default: Cache }).default,
      waitUntil: (work) => context.waitUntil(work),
    }),
};
