/**
 * App-origin content-addressed store for game files (#3009): one Cache Storage keyed by sha256, shared by every game
 * and version, so a reload or a new version downloads only hashes the device does not hold yet.
 */
const CACHE_NAME = 'ogm-cas-v1';
const KEY_ROOT = 'https://cas.ogm.invalid/';
const HASH = /^[0-9a-f]{64}$/u;
const SHARED = /^a\/([0-9a-f]{64})\.[a-z0-9]{1,12}$/u;
const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
export const PLAN_PATH = 'assets/cache-plan.json';

/** The build's validated hash manifest: which hashes it may serve, and which request path names which hash. */
export type PlanIndex = { hashes: ReadonlySet<string>; paths: ReadonlyMap<string, string> };
export type CachedBlob = { body: ArrayBuffer; type: string };
/** A miss this request will fetch: `save` stores its verified bytes, `release` lets waiting requests go on. */
export type StoreClaim = { save(body: ArrayBuffer, type: string): void; release(): void };

/** Hashes being fetched now, shared by every frame: a second request waits and reads the stored copy. */
const inflight = new Map<string, Promise<void>>();

/**
 * One frame's view of the store. The plan is fetched once, with the frame's session and binding, and a stored file is
 * served only for a hash that plan lists. The game's own plan request is answered from that copy.
 */
export function frameHashStore(
  scope: { gameId: string; buildId: string; maxBytes: number; previewTicket?: string; liveTicket?: string },
  fetchPlan: (headers: Headers) => Promise<Response>,
) {
  const { gameId, buildId, maxBytes } = scope;
  // Review previews and live builds change in place; only immutable builds use the hash store.
  if (typeof caches === 'undefined' || scope.previewTicket || scope.liveTicket) return undefined;
  let plan: Promise<{ index: PlanIndex | null; body: ArrayBuffer; headers: Headers } | null> | undefined;
  const loadPlan = (headers: Headers) =>
    (plan ??= (async () => {
      const planHeaders = new Headers(headers);
      planHeaders.delete('range');
      const response = await fetchPlan(planHeaders);
      if (response.status !== 200 || Number(response.headers.get('content-length')) > maxBytes) {
        void response.body?.cancel().catch(() => undefined);
        return null;
      }
      const body = await response.arrayBuffer();
      return { index: planIndex(body, gameId, buildId), body, headers: response.headers };
    })().catch(() => null));
  return async (
    { path, range }: { path: string; range?: string },
    headers: Headers,
    signal: AbortSignal,
  ): Promise<{ response?: Response; claim?: StoreClaim }> => {
    const loaded = await loadPlan(headers);
    if (loaded && path === PLAN_PATH && !range)
      return { response: new Response(loaded.body.slice(0), { status: 200, headers: loaded.headers }) };
    const hash = hashForPath(loaded?.index ?? null, path);
    if (!hash) return {};
    let cached = await readBlob(hash);
    const pending = cached ? undefined : inflight.get(hash);
    if (pending) {
      await pending;
      cached = await readBlob(hash);
    }
    if (cached) return { response: blobResponse(cached, range) };
    // A stopped request must not hold a claim nobody releases.
    if (range || inflight.has(hash) || signal.aborted) return {};
    let resolve!: () => void;
    const stored = new Promise<void>((done) => (resolve = done));
    inflight.set(hash, stored);
    let saving = false;
    const release = () => {
      if (inflight.get(hash) === stored) inflight.delete(hash);
      resolve();
    };
    return {
      claim: {
        save(body, type) {
          saving = true;
          // The frame gets its bytes without waiting for the write.
          void storeBlob(hash, body.slice(0), type).finally(release);
        },
        release: () => saving || release(),
      },
    };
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
  const paths = new Map<string, string>();
  const conflicts = new Set<string>();
  const add = (path: string, hash: string) => {
    if (paths.has(path) && paths.get(path) !== hash) conflicts.add(path);
    else paths.set(path, hash);
  };
  for (const entry of entries as Array<{ url?: unknown; sha256?: unknown; sourcePath?: unknown }>) {
    if (typeof entry?.sha256 !== 'string' || !HASH.test(entry.sha256) || typeof entry.url !== 'string') continue;
    hashes.add(entry.sha256);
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
  return { hashes, paths };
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
