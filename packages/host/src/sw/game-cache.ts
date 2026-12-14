const RETIRED = ['gm-assets', 'gm-pages', 'gm-blobs-v1', 'gm-builds-v1'] as const;
const STANDALONE = '?standalone=1';
const BUILD_ROOT = /^\/g\/[a-z0-9][a-z0-9_-]{0,63}\/(?!pv-|preview-)[a-z0-9][a-z0-9_-]{0,63}\//iu;
const SHARED_BLOB = /^\/a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u;

interface OfflineBuild {
  root: string;
  entry: string;
  cacheName: string;
}

type CacheRoute = { strategy: 'pass' } | { strategy: 'cache-first' | 'network-first'; build: OfflineBuild };

function standaloneBuild(url: URL): OfflineBuild | undefined {
  const root = BUILD_ROOT.exec(url.pathname)?.[0];
  if (!root || url.pathname !== `${root}index.html` || url.search !== STANDALONE) return undefined;
  return { root, entry: `${url.origin}${url.pathname}${url.search}`, cacheName: `gm-offline-v1:${root}` };
}

function artifactPath(url: URL): boolean {
  return (BUILD_ROOT.test(url.pathname) || SHARED_BLOB.test(url.pathname)) && !/%(?:2f|5c)/iu.test(url.pathname);
}

function isBuildAsset(url: URL, build: OfflineBuild): boolean {
  return !url.search && (url.pathname.startsWith(build.root) || SHARED_BLOB.test(url.pathname));
}

export function classifyGameRequest(request: Request, workerOrigin: string, clientUrl?: string): CacheRoute {
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== workerOrigin ||
    !artifactPath(url) ||
    request.headers.has('range') ||
    request.headers.has('authorization') ||
    request.headers.has('x-ogm-artifact-proof')
  ) {
    return { strategy: 'pass' };
  }
  if (request.mode === 'navigate') {
    const build = request.destination === 'document' ? standaloneBuild(url) : undefined;
    return build ? { strategy: 'network-first', build } : { strategy: 'pass' };
  }
  const client = clientUrl ? new URL(clientUrl) : undefined;
  const build = client?.origin === workerOrigin ? standaloneBuild(client) : undefined;
  return build && isBuildAsset(url, build) ? { strategy: 'cache-first', build } : { strategy: 'pass' };
}

interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEventLike extends ExtendableEventLike {
  clientId: string;
  request: Request;
  respondWith(response: Promise<Response>): void;
}

interface WorkerClient {
  type: string;
  frameType: string;
  url: string;
}

interface MessageEventLike extends ExtendableEventLike {
  source: WorkerClient | MessagePort | null;
  data: unknown;
  ports: readonly MessagePort[];
}

interface WorkerScopeLike {
  location: Location;
  caches: CacheStorage;
  clients: { claim(): Promise<void>; get(id: string): Promise<WorkerClient | undefined> };
  skipWaiting(): Promise<void>;
  addEventListener(type: string, listener: (event: never) => void): void;
}

const worker = globalThis as unknown as WorkerScopeLike;
const pinOperations = new Set<string>();

if (typeof worker.addEventListener === 'function' && 'clients' in worker) {
  worker.addEventListener('install', ((event: ExtendableEventLike) => {
    event.waitUntil(worker.skipWaiting());
  }) as (event: never) => void);
  worker.addEventListener('activate', ((event: ExtendableEventLike) => {
    event.waitUntil(retireCaches(worker.caches).then(() => worker.clients.claim()));
  }) as (event: never) => void);
  worker.addEventListener('fetch', ((event: FetchEventLike) => {
    const url = new URL(event.request.url);
    if (url.origin !== worker.location.origin || !artifactPath(url)) return;
    if (event.request.mode === 'navigate') {
      const route = classifyGameRequest(event.request, worker.location.origin);
      if (route.strategy === 'network-first') event.respondWith(launch(event.request, route.build));
    } else if (event.clientId) {
      event.respondWith(serveAsset(event));
    }
  }) as (event: never) => void);
  worker.addEventListener('message', ((event: MessageEventLike) => {
    const port = event.ports[0];
    if (!port || !event.data || typeof event.data !== 'object' || !('type' in event.data)) return;
    if (event.data.type !== 'gm:pin-game' && event.data.type !== 'gm:unpin-game') return;
    event.waitUntil(handlePinMessage(event).then((ok) => port.postMessage({ ok })));
  }) as (event: never) => void);
}

export async function retireCaches(cacheStorage: CacheStorage): Promise<void> {
  await Promise.all(RETIRED.map((name) => cacheStorage.delete(name).catch(() => false)));
}

async function launch(request: Request, build: OfflineBuild): Promise<Response> {
  try {
    return await fetch(request, { cache: 'no-store' });
  } catch (error) {
    const saved = await worker.caches.match(build.entry, { cacheName: build.cacheName }).catch(() => undefined);
    if (saved) return saved;
    throw error;
  }
}

async function serveAsset(event: FetchEventLike): Promise<Response> {
  const client = await worker.clients.get(event.clientId).catch(() => undefined);
  const route = classifyGameRequest(event.request, worker.location.origin, topLevelWindowUrl(client));
  if (route.strategy === 'cache-first') {
    const { entry, cacheName } = route.build;
    const saved = await worker.caches
      .match(entry, { cacheName })
      .then((complete) => complete && worker.caches.match(event.request.url, { cacheName }))
      .catch(() => undefined);
    if (saved) return saved;
  }
  return fetch(event.request);
}

function topLevelWindowUrl(client: WorkerClient | undefined): string | undefined {
  if (client?.type !== 'window') return undefined;
  return client.frameType === 'top-level' || client.frameType === 'auxiliary' ? client.url : undefined;
}

async function handlePinMessage({ data, source }: MessageEventLike): Promise<boolean> {
  const sourceUrl = source && 'type' in source ? topLevelWindowUrl(source) : undefined;
  if (!sourceUrl) return false;
  const url = new URL(sourceUrl);
  const build = url.origin === worker.location.origin ? standaloneBuild(url) : undefined;
  if (!build || pinOperations.has(build.cacheName)) return false;
  const message = data as { type: 'gm:pin-game' | 'gm:unpin-game'; assets?: unknown };
  pinOperations.add(build.cacheName);
  try {
    if (message.type === 'gm:unpin-game') await worker.caches.delete(build.cacheName);
    else await pinBuild(build, message.assets);
    return true;
  } catch {
    return false;
  } finally {
    pinOperations.delete(build.cacheName);
  }
}

async function pinBuild(build: OfflineBuild, inventory: unknown): Promise<void> {
  if (!Array.isArray(inventory)) throw new Error('Missing offline inventory');
  const origin = new URL(build.entry).origin;
  const urls = new Set<string>();
  for (const asset of inventory as unknown[]) {
    if (typeof asset !== 'string') throw new Error('Invalid offline asset');
    const url = new URL(asset, build.entry);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      url.hash ||
      !artifactPath(url) ||
      !isBuildAsset(url, build)
    ) {
      throw new Error('Invalid offline asset');
    }
    urls.add(url.href);
  }
  const { entry, cacheName } = build;
  const inventoryKey = new URL('?gm-offline-inventory=1', entry).href;
  const expected = JSON.stringify([...urls].sort());
  const stored = await worker.caches.match(inventoryKey, { cacheName });
  const sameInventory = (await stored?.text()) === expected;
  if (await worker.caches.match(entry, { cacheName })) {
    if (!sameInventory) throw new Error('Unpin before changing the inventory');
    return;
  }

  const page = await download(entry);
  // Resume public files from the same inventory after a network interruption or worker restart.
  if (!sameInventory) await worker.caches.delete(cacheName);
  const cache = await worker.caches.open(cacheName);
  if (!sameInventory) await cache.put(inventoryKey, new Response(expected));
  for (const url of urls) {
    if (!(await cache.match(url))) await cache.put(url, await download(url));
  }
  await cache.put(entry, page);
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error' });
  // Commas inside quoted directive values do not separate directives.
  const cacheControl = response.headers.get('cache-control')?.replace(/"(?:[^"\\]|\\.)*"/gu, '[quoted]') ?? '';
  const directives = cacheControl.split(',').map((part) => part.trim().toLowerCase());
  if (
    response.status !== 200 ||
    cacheControl.includes('"') ||
    !directives.includes('public') ||
    directives.some((part) => /^(?:private|no-store)(?:[\s=]|$)/u.test(part))
  ) {
    throw new Error('File is ineligible for offline export');
  }
  return response;
}
