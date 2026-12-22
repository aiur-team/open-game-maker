/**
 * App-origin content-addressed store for game files (#3009): one Cache Storage keyed by sha256, shared by every game
 * and version, so a reload or a new version downloads only hashes the device does not hold yet.
 */
import { cdnKey, readCdnBlob, validCdnRoot } from './asset-cdn-read.js';

const CACHE_NAME = 'ogm-cas-v1';
const KEY_ROOT = 'https://cas.ogm.invalid/';
const HASH = /^[0-9a-f]{64}$/u;
const SHARED = /^a\/([0-9a-f]{64})\.[a-z0-9]{1,12}$/u;
const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
/** A ranged miss up to this size is fetched whole and stored; bigger media keeps streaming by range. */
const WHOLE_FILE_BYTES = 16 * 1024 * 1024;
export const PLAN_PATH = 'assets/cache-plan.json';

/** The build's validated hash manifest: which hashes it may serve, and which request path names which hash. */
export type PlanIndex = {
  hashes: ReadonlySet<string>;
  paths: ReadonlyMap<string, string>;
  sizes: ReadonlyMap<string, number>;
};
export type CachedBlob = { body: ArrayBuffer; type: string };
/** A miss this request will fetch: `save` stores its verified bytes, `release` lets waiting requests go on. */
export type StoreClaim = { save(body: ArrayBuffer, type: string): void; release(): void };

/** Hashes being fetched now, shared by every frame: a second request waits and reads the stored copy. */
const inflight = new Map<string, Promise<void>>();

/** Answers a frame's requests, or leaves one to the caller with a claim to store its bytes. */
export type FrameStore = (
  request: { path: string; range?: string; limit: number },
  headers: Headers,
  signal: AbortSignal,
  progress?: (receivedBytes?: boolean) => void,
) => Promise<{ response?: Response; claim?: StoreClaim }>;

type LoadedPlan = { index: PlanIndex | null; body: ArrayBuffer; headers: Headers };
export type FetchFile = (path: string, headers: Headers, signal?: AbortSignal) => Promise<Response>;

/** An immutable build's plan never changes: one download per build per device, not one per frame (#3356). */
async function loadPlan(
  { gameId, buildId, maxBytes }: { gameId: string; buildId: string; maxBytes: number },
  headers: Headers,
  fetchFile: FetchFile,
): Promise<LoadedPlan | null> {
  const key = `${KEY_ROOT}plan/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}`;
  const kept = await readPlan(key, gameId, buildId);
  if (kept) return kept;
  const planHeaders = new Headers(headers);
  planHeaders.delete('range');
  const response = await fetchFile(PLAN_PATH, planHeaders);
  if (response.status !== 200 || Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    return null;
  }
  const body = await response.arrayBuffer();
  const index = planIndex(body, gameId, buildId);
  if (index) void storePlan(key, body.slice(0), response.headers);
  return { index, body, headers: response.headers };
}

/**
 * WebKit reads audio and video by range, and a ranged miss passed through is never stored. A planned file small enough
 * is fetched whole once, checked and stored, and the frame gets its range sliced from it (#3356).
 */
async function fetchWhole(
  { path, size }: { path: string; size: number },
  headers: Headers,
  signal: AbortSignal,
  fetchFile: FetchFile,
  progress: (receivedBytes?: boolean) => void,
): Promise<CachedBlob | null> {
  const whole = new Headers(headers);
  whole.delete('range');
  const response = await fetchFile(path, whole, signal);
  if (
    response.status !== 200 ||
    response.headers.get('x-ogm-transformed-integrity') !== 'identity' ||
    (response.headers.has('content-length') && Number(response.headers.get('content-length')) !== size) ||
    !response.body
  ) {
    void response.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    received += next.value.byteLength;
    if (received > size) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(next.value);
    progress(true);
  }
  // A short body is not the planned file: the frame gets its range from the network instead.
  if (received !== size) return null;
  const body = new Uint8Array(received);
  chunks.reduce((offset, chunk) => (body.set(chunk, offset), offset + chunk.byteLength), 0);
  return { body: body.buffer, type: response.headers.get('x-ogm-asset-content-type') ?? '' };
}

/**
 * One frame's view of the store. The plan comes from the device or, once per build, the network with the frame's session
 * and binding, and a stored file is served only for a hash that plan lists. The game's own plan request is answered
 * from that copy.
 */
export function frameHashStore(
  scope: {
    gameId: string;
    buildId: string;
    maxBytes: number;
    previewTicket?: string;
    liveTicket?: string;
    /** The asset CDN root (`https://…/`): a planned shared blob is read there first, then from the NUC (#3307). */
    cdnRoot?: string;
  },
  fetchFile: FetchFile,
): FrameStore | undefined {
  if (scope.cdnRoot !== undefined && !validCdnRoot(scope.cdnRoot)) throw new TypeError('invalid asset CDN root');
  // Review previews and live builds change in place; only immutable builds use the hash store.
  if (typeof caches === 'undefined' || scope.previewTicket || scope.liveTicket) return undefined;
  let plan: Promise<LoadedPlan | null> | undefined;
  // One CDN failure sends the rest of this frame to the NUC: a stalled CDN must not cost 8 s per file.
  let cdnFailed = false;
  return async ({ path, range, limit }, headers, signal, progress = () => undefined) => {
    const loaded = await (plan ??= loadPlan(scope, headers, fetchFile).catch(() => null));
    if (loaded && path === PLAN_PATH && !range)
      return { response: new Response(loaded.body.slice(0), { status: 200, headers: loaded.headers }) };
    const hash = hashForPath(loaded?.index ?? null, path);
    if (!hash) return {};
    let cached = await readBlob(hash);
    // A range never waits on another request's download: it would sit silent past the idle timeout. It streams instead.
    const pending = cached || range ? undefined : inflight.get(hash);
    if (pending) {
      await pending;
      cached = await readBlob(hash);
    }
    if (cached) return { response: blobResponse(cached, range) };
    // A stopped request must not hold a claim nobody releases.
    if (inflight.has(hash) || signal.aborted) return {};
    const size = loaded?.index?.sizes.get(hash);
    if (range && !(size !== undefined && size <= Math.min(WHOLE_FILE_BYTES, limit))) return {};
    let resolve!: () => void;
    const stored = new Promise<void>((done) => (resolve = done));
    inflight.set(hash, stored);
    let saving = false;
    const release = () => {
      if (inflight.get(hash) === stored) inflight.delete(hash);
      resolve();
    };
    const claim = {
      save(body: ArrayBuffer, type: string) {
        saving = true;
        // The frame gets its bytes without waiting for the write.
        void storeBlob(hash, body.slice(0), type).finally(release);
      },
      release: () => saving || release(),
    };
    const key = scope.cdnRoot && !cdnFailed ? cdnKey(path) : undefined;
    if (key) {
      const blob = await readCdnBlob(`${scope.cdnRoot}${key}`, { hash, maxBytes: limit, size }, signal, progress);
      if (blob) {
        claim.save(blob.body, blob.type);
        return { response: blobResponse(blob, range) };
      }
      // A stopped request never hands its claim back: the broker has already moved on.
      if (signal.aborted) {
        claim.release();
        return {};
      }
      cdnFailed = true;
    }
    if (!range) return { claim };
    try {
      const blob = await fetchWhole({ path, size: size! }, headers, signal, fetchFile, progress);
      // Anything unexpected (a transform, a wrong size) falls back to the ranged request, stored nowhere.
      if (!blob) return {};
      claim.save(blob.body, blob.type);
      return { response: blobResponse(blob, range) };
    } finally {
      claim.release();
    }
  };
}

const encodePath = (path: string) =>
  path
    .split('/')
    .map((part) => encodeURIComponent(decodeURIComponent(part)))
    .join('/');

/** Parse `assets/cache-plan.json`; entry URLs resolve like the SDK loader resolves them. */
export function planIndex(body: ArrayBuffer, gameId: string, buildId: string): PlanIndex | null {
  let entries: unknown;
  try {
    entries = (JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as { entries?: unknown })?.entries;
  } catch {
    return null;
  }
  if (!Array.isArray(entries)) return null;
  const root = new URL('https://build.invalid/');
  const plan = new URL(PLAN_PATH, root);
  const published = `/g/${gameId}/${buildId}/`;
  const hashes = new Set<string>();
  const sizes = new Map<string, number>();
  const paths = new Map<string, string>();
  const conflicts = new Set<string>();
  const add = (path: string, hash: string) => {
    if (paths.has(path) && paths.get(path) !== hash) conflicts.add(path);
    else paths.set(path, hash);
  };
  for (const entry of entries as Array<{ url?: unknown; sha256?: unknown; sourcePath?: unknown; bytes?: unknown }>) {
    if (typeof entry?.sha256 !== 'string' || !HASH.test(entry.sha256) || typeof entry.url !== 'string') continue;
    hashes.add(entry.sha256);
    if (Number.isSafeInteger(entry.bytes) && (entry.bytes as number) >= 0)
      sizes.set(entry.sha256, entry.bytes as number);
    try {
      if (typeof entry.sourcePath === 'string' && !entry.sourcePath.startsWith('/'))
        add(encodePath(new URL(entry.sourcePath, root).pathname.slice(1)), entry.sha256);
      const url = new URL(entry.url, entry.url.startsWith('./') || entry.url === entry.sourcePath ? root : plan);
      if (url.origin !== root.origin) continue;
      const path = url.pathname.startsWith(published) ? url.pathname.slice(published.length) : url.pathname.slice(1);
      add(encodePath(path), entry.sha256);
    } catch {
      // A malformed entry only loses its own cache key.
    }
  }
  for (const path of conflicts) paths.delete(path);
  return { hashes, paths, sizes };
}

/** A request path maps to a hash only when this build's plan lists that hash. */
export function hashForPath(index: PlanIndex | null, path: string): string | undefined {
  if (!index) return undefined;
  const shared = SHARED.exec(path);
  const hash = shared ? shared[1] : index.paths.get(path);
  return hash && index.hashes.has(hash) ? hash : undefined;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const open = () => (typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(CACHE_NAME));

/** A stored blob is re-hashed on every read: a corrupt or expired entry is dropped and fetched again. */
export async function readBlob(hash: string): Promise<CachedBlob | null> {
  try {
    const cache = await open();
    const hit = await cache?.match(KEY_ROOT + hash);
    if (!cache || !hit) return null;
    const body = await hit.arrayBuffer();
    if (Date.now() - Number(hit.headers.get('x-ogm-stored-at')) < MAX_AGE_MS && (await sha256Hex(body)) === hash)
      return { body, type: hit.headers.get('x-ogm-asset-content-type') ?? '' };
    await cache.delete(KEY_ROOT + hash);
    return null;
  } catch {
    return null;
  }
}

/** Store verified bytes. A full quota or a browser without Cache Storage only means the next load fetches again. */
export async function storeBlob(hash: string, body: ArrayBuffer, type: string): Promise<boolean> {
  try {
    if ((await sha256Hex(body)) !== hash) return false;
    const cache = await open();
    if (!cache) return false;
    await cache.put(
      KEY_ROOT + hash,
      new Response(body, {
        headers: { 'x-ogm-asset-content-type': type, 'x-ogm-stored-at': String(Date.now()) },
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/** A file kept by a name instead of its hash, for a caller that checks it itself. */
export async function readNamed(name: string): Promise<ArrayBuffer | null> {
  try {
    return (await (await (await open())?.match(KEY_ROOT + name))?.arrayBuffer()) ?? null;
  } catch {
    return null;
  }
}

export async function storeNamed(name: string, body: ArrayBuffer): Promise<void> {
  try {
    await (await open())?.put(KEY_ROOT + name, new Response(body));
  } catch {
    // The next frame downloads it again.
  }
}

const PLAN_HEADERS = ['content-type', 'x-ogm-asset-content-type', 'x-ogm-transformed-integrity'];

/** A kept plan is served only while it is younger than a year and still parses. */
async function readPlan(key: string, gameId: string, buildId: string) {
  try {
    const cache = await open();
    const hit = await cache?.match(key);
    if (!cache || !hit) return null;
    const body = await hit.arrayBuffer();
    const index = planIndex(body, gameId, buildId);
    if (index && Date.now() - Number(hit.headers.get('x-ogm-stored-at')) < MAX_AGE_MS) {
      const headers = new Headers();
      for (const name of PLAN_HEADERS) if (hit.headers.has(name)) headers.set(name, hit.headers.get(name)!);
      headers.set('content-length', String(body.byteLength));
      return { index, body, headers };
    }
    await cache.delete(key);
    return null;
  } catch {
    return null;
  }
}

async function storePlan(key: string, body: ArrayBuffer, from: Headers): Promise<void> {
  try {
    const headers = new Headers({ 'x-ogm-stored-at': String(Date.now()) });
    for (const name of PLAN_HEADERS) if (from.has(name)) headers.set(name, from.get(name)!);
    await (await open())?.put(key, new Response(body, { headers }));
  } catch {
    // The next frame downloads the plan again.
  }
}

/** Answer a GET (optionally ranged) from stored bytes with the headers the broker forwards. */
export function blobResponse({ body, type }: CachedBlob, range?: string): Response {
  const size = body.byteLength;
  const headers: Record<string, string> = { 'accept-ranges': 'bytes', 'x-ogm-transformed-integrity': 'identity' };
  if (type) headers['x-ogm-asset-content-type'] = type;
  if (!range) return new Response(body, { status: 200, headers: { ...headers, 'content-length': String(size) } });
  const [, first = '', last = ''] = /^bytes=(\d*)-(\d*)$/u.exec(range) ?? [];
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first ? Math.min(last ? Number(last) : size - 1, size - 1) : size - 1;
  if (start >= size || start > end)
    return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
  return new Response(body.slice(start, end + 1), {
    status: 206,
    headers: {
      ...headers,
      'content-length': String(end - start + 1),
      'content-range': `bytes ${start}-${end}/${size}`,
    },
  });
}
