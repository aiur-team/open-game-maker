/** Serve an opaque frame's asset requests using the signed-in app's session. */
import { artifactBytePath } from './asset-endpoint.js';
import { blobResponse, hashForPath, PLAN_PATH, planIndex, readBlob, storeBlob, type PlanIndex } from './asset-cas.js';

const MAX_ACTIVE = 4;
const MAX_PENDING = 256;
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_BUFFERED_BYTES = 256 * 1024 * 1024;
const IDLE_TIMEOUT_MS = 30_000;

type AssetRequest = { id: string; path: string; limit: number; method: 'GET' | 'HEAD'; range?: string };
class AssetTooLarge extends Error {}
/** Hashes being fetched and stored now, shared by every frame: a second request waits and reads the stored copy. */
const inflight = new Map<string, Promise<void>>();
const safeRange = (range: string): boolean => {
  if (range.length > 128) return false;
  const match = /^bytes=(\d*)-(\d*)$/u.exec(range);
  return (
    !!match &&
    !!(match[1] || match[2]) &&
    [match[1], match[2]].every((part) => !part || Number.isSafeInteger(Number(part)))
  );
};
const HEADER_NAMES = [
  'content-length',
  'content-range',
  'accept-ranges',
  'retry-after',
  'x-ogm-asset-content-type',
  'x-ogm-transformed-integrity',
] as const;

function requestPath(path: string): string | null {
  if (path.length > 4096 || path.startsWith('/') || path.includes('#')) return null;
  const [rawPath, query, extra] = path.split('?');
  if (!rawPath || extra !== undefined) return null;
  try {
    const parts = rawPath.split('/').map(decodeURIComponent);
    if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\]/u.test(part) || part.includes('\0')))
      return null;
    const encoded = parts.map(encodeURIComponent).join('/');
    const params = new URLSearchParams(query ?? '');
    if ([...params.keys()].some((key) => key !== 'frameObserver' && key !== 'entryAudio')) return null;
    if (query && encoded !== 'index.html') return null;
    const suffix = params.toString();
    return encoded + (suffix ? `?${suffix}` : '');
  } catch {
    return null;
  }
}

async function boundedBody(
  response: Response,
  reserve: (bytes: number) => void,
  progress: (receivedBytes?: boolean) => void,
  aborted: Promise<never>,
  maxBytes: number,
): Promise<ArrayBuffer> {
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new AssetTooLarge();
  }
  if (!response.body) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      progress(value.byteLength > 0);
      size += value.byteLength;
      if (size > maxBytes) throw new AssetTooLarge();
      reserve(value.byteLength);
      chunks.push(value.slice());
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  }
  reserve(size);
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output.buffer;
}

/** A port belongs to one frame and can fetch only the selected build. */
export function serveAssetPort(
  port: MessagePort,
  gameId: string,
  buildId: string,
  limits: {
    maxAssetBytes?: number;
    maxBufferedBytes?: number;
    idleTimeoutMs?: number;
    onProgress?: () => void;
    previewTicket?: string;
    liveTicket?: string;
    snapshotId?: string;
    frameBinding?: boolean;
    assetApiUrl?: (path: string) => string;
  } = {},
): () => void {
  if (!/^[A-Za-z0-9_-]+$/u.test(gameId) || !/^[A-Za-z0-9_-]+$/u.test(buildId)) throw new TypeError('invalid build');
  if (
    limits.previewTicket !== undefined &&
    (!/^[1-9]\d{0,15}$/u.test(limits.previewTicket) || !/^preview-[0-9a-f-]{36}$/u.test(buildId))
  )
    throw new TypeError('invalid preview');
  if (
    limits.liveTicket !== undefined &&
    (limits.previewTicket !== undefined ||
      !/^[1-9]\d{0,15}$/u.test(limits.liveTicket) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(buildId))
  )
    throw new TypeError('invalid live preview');
  if (limits.snapshotId !== undefined && (!limits.frameBinding || limits.previewTicket || limits.liveTicket))
    throw new TypeError('unexpected snapshot');
  const maxAssetBytes = limits.maxAssetBytes ?? MAX_BYTES;
  const maxBufferedBytes = limits.maxBufferedBytes ?? MAX_BUFFERED_BYTES;
  const idleTimeoutMs = limits.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  if (
    !Number.isSafeInteger(maxAssetBytes) ||
    maxAssetBytes < 1 ||
    maxAssetBytes > MAX_BYTES ||
    !Number.isSafeInteger(maxBufferedBytes) ||
    maxBufferedBytes < 1 ||
    maxBufferedBytes > MAX_BUFFERED_BYTES ||
    !Number.isSafeInteger(idleTimeoutMs) ||
    idleTimeoutMs < 1 ||
    idleTimeoutMs > IDLE_TIMEOUT_MS
  )
    throw new TypeError('invalid asset limits');
  if (maxBufferedBytes < 2 * maxAssetBytes) throw new TypeError('asset buffer limit is too small');
  const assetApiUrl = limits.assetApiUrl ?? ((path: string) => path);
  const prefix = assetApiUrl(artifactBytePath(gameId, buildId, limits));
  const queue: AssetRequest[] = [];
  const ids = new Set<string>();
  const activeRequests = new Map<string, { controller: AbortController; canceled: boolean; waitingAck: boolean }>();
  const acknowledgements = new Map<string, { nonce: string; resolve: () => void }>();
  const controller = new AbortController();
  const bindingController = new AbortController();
  controller.signal.addEventListener('abort', () => bindingController.abort(), { once: true });
  const frameId = limits.frameBinding
    ? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    : undefined;
  const bindingTimer = frameId ? setTimeout(() => bindingController.abort(), idleTimeoutMs) : undefined;
  type FrameBinding = { token: string; refreshAt: number };
  const readBinding = async (response: Response): Promise<FrameBinding | null> => {
    if (response.status !== 200) return null;
    const body = (await response.json()) as { binding?: unknown; renewInMs?: unknown };
    return typeof body.binding === 'string' &&
      /^[A-Za-z0-9_-]{1,3072}\.[A-Za-z0-9_-]{43}$/u.test(body.binding) &&
      typeof body.renewInMs === 'number' &&
      Number.isSafeInteger(body.renewInMs) &&
      body.renewInMs >= 0 &&
      body.renewInMs <= 12 * 60 * 60 * 1000
      ? { token: body.binding, refreshAt: performance.now() + body.renewInMs }
      : null;
  };
  const registerBinding = async (): Promise<FrameBinding | null> => {
    const body = JSON.stringify({
      id: frameId,
      kind: limits.liveTicket ? 'live' : limits.previewTicket ? 'preview' : 'build',
      game: gameId,
      build: buildId,
      ...(limits.liveTicket || limits.previewTicket ? { ticket: limits.liveTicket ?? limits.previewTicket } : {}),
      ...(limits.snapshotId !== undefined ? { snapshotId: limits.snapshotId } : {}),
    });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (bindingController.signal.aborted) return null;
      const request = new AbortController();
      const cancel = () => request.abort();
      bindingController.signal.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(cancel, Math.max(1, Math.floor(idleTimeoutMs / 2)));
      const stopped = new Promise<never>((_resolve, reject) =>
        request.signal.addEventListener('abort', () => reject(new Error('frame registration stopped')), { once: true }),
      );
      try {
        const response = await Promise.race([
          fetch(assetApiUrl('/api/v1/artifacts/frame-bindings'), {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json', 'x-ogm-artifact-request': '1' },
            body,
            signal: request.signal,
            redirect: 'error',
          }),
          stopped,
        ]);
        if (response.status >= 500 && attempt === 0) {
          void response.body?.cancel().catch(() => undefined);
          continue;
        }
        return await Promise.race([readBinding(response), stopped]);
      } catch {
        if (bindingController.signal.aborted || attempt === 1) return null;
      } finally {
        clearTimeout(timer);
        bindingController.signal.removeEventListener('abort', cancel);
      }
    }
    return null;
  };
  let binding = frameId
    ? Promise.resolve()
        .then(registerBinding)
        .finally(() => clearTimeout(bindingTimer))
    : Promise.resolve(null);
  let renewal: Promise<FrameBinding | null> | undefined;
  const activeBinding = async (force = false): Promise<FrameBinding | null> => {
    const current = await binding;
    if (!current || controller.signal.aborted) return null;
    if (!force && current.refreshAt > performance.now()) return current;
    if (!renewal) {
      const renewController = new AbortController();
      const cancel = () => renewController.abort();
      controller.signal.addEventListener('abort', cancel, { once: true });
      if (controller.signal.aborted) cancel();
      const timer = setTimeout(cancel, idleTimeoutMs);
      renewal = fetch(assetApiUrl('/api/v1/artifacts/frame-bindings/renew'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-ogm-artifact-request': '1', 'x-ogm-frame-binding': current.token },
        signal: renewController.signal,
        redirect: 'error',
      })
        .then(readBinding)
        .catch(() => null)
        .then((next) => {
          if (next) binding = Promise.resolve(next);
          return next;
        })
        .finally(() => {
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', cancel);
          renewal = undefined;
        });
    }
    return renewal;
  };
  const fetchAsset = async (path: string, method: 'GET' | 'HEAD', headers: Headers, signal: AbortSignal) => {
    const once = () =>
      fetch(prefix + path, { method, credentials: 'include', cache: 'no-store', headers, signal, redirect: 'error' });
    const response = await once();
    if (!frameId || response.status !== 404) return response;
    const current = await activeBinding(true);
    if (!current) return response;
    void response.body?.cancel().catch(() => undefined);
    headers.set('x-ogm-frame-binding', current.token);
    return once();
  };
  // Review previews and live builds change in place; only immutable builds use the hash store.
  const storeHashes =
    typeof caches !== 'undefined' && limits.previewTicket === undefined && limits.liveTicket === undefined;
  let plan: Promise<{ index: PlanIndex | null; body: ArrayBuffer; headers: Headers } | null> | undefined;
  /** Fetched once per frame with its session and binding: a cached hash is served only if this plan lists it. */
  const loadPlan = (headers: Headers) =>
    (plan ??= (async () => {
      const planHeaders = new Headers(headers);
      planHeaders.delete('range');
      const response = await fetchAsset(PLAN_PATH, 'GET', planHeaders, controller.signal);
      if (response.status !== 200 || Number(response.headers.get('content-length')) > maxAssetBytes) {
        void response.body?.cancel().catch(() => undefined);
        return null;
      }
      const body = await response.arrayBuffer();
      return { index: planIndex(body, gameId, buildId), body, headers: response.headers };
    })().catch(() => null));
  let active = 0;
  let admitted = 0;
  let buffered = 0;
  let closed = false;
  let nextProgressReport = 0;
  const reportProgress = () => {
    const now = Date.now();
    if (now < nextProgressReport) return;
    nextProgressReport = now + 1_000;
    try {
      limits.onProgress?.();
    } catch {
      // Progress observers must not change asset delivery.
    }
  };
  const send = (data: object, transfer: Transferable[] = []) => {
    if (closed) return;
    try {
      port.postMessage(data, transfer);
    } catch {
      stop();
    }
  };
  const pump = () => {
    while (!closed && active < MAX_ACTIVE && queue.length && admitted + 2 * queue[0]!.limit <= maxBufferedBytes) {
      const request = queue.shift()!;
      active += 1;
      admitted += 2 * request.limit;
      void (async () => {
        let reserved = 0;
        let waitingAck = false;
        let storeAs: { hash: string; done: () => void } | undefined;
        const requestController = new AbortController();
        const activeRequest = { controller: requestController, canceled: false, waitingAck: false };
        activeRequests.set(request.id, activeRequest);
        const stopRequest = () => requestController.abort();
        controller.signal.addEventListener('abort', stopRequest, { once: true });
        let timer: ReturnType<typeof setTimeout> | undefined;
        let lastProgress = Date.now();
        const progress = (receivedBytes = false) => {
          clearTimeout(timer);
          timer = setTimeout(stopRequest, idleTimeoutMs);
          if (receivedBytes) reportProgress();
          if (Date.now() - lastProgress >= 10_000) {
            lastProgress = Date.now();
            send({ type: 'progress', id: request.id });
          }
        };
        let rejectAbort!: (reason: Error) => void;
        const aborted = new Promise<never>((_resolve, reject) => {
          rejectAbort = reject;
        });
        const onAbort = () => rejectAbort(new Error('Asset request stopped'));
        requestController.signal.addEventListener('abort', onAbort, { once: true });
        send({ type: 'started', id: request.id });
        progress();
        try {
          const headers = new Headers({ 'x-ogm-artifact-request': '1' });
          if (request.range) headers.set('range', request.range);
          if (frameId) {
            const current = await Promise.race([activeBinding(), aborted]);
            if (!current) throw new Error('frame binding unavailable');
            headers.set('x-ogm-frame-binding', current.token);
          }
          let response: Response | undefined;
          if (storeHashes && request.method === 'GET') {
            const loaded = await Promise.race([loadPlan(headers), aborted]);
            if (loaded && request.path === PLAN_PATH && !request.range)
              response = new Response(loaded.body.slice(0), { status: 200, headers: loaded.headers });
            const hash = hashForPath(loaded?.index ?? null, request.path);
            if (hash) {
              let cached = await Promise.race([readBlob(hash), aborted]);
              const pending = cached ? undefined : inflight.get(hash);
              if (pending) {
                await Promise.race([pending, aborted]);
                cached = await Promise.race([readBlob(hash), aborted]);
              }
              if (cached) response = blobResponse(cached, request.range);
              else if (!request.range && !inflight.has(hash)) {
                let resolve!: () => void;
                const stored = new Promise<void>((done) => (resolve = done));
                inflight.set(hash, stored);
                storeAs = {
                  hash,
                  done: () => {
                    if (inflight.get(hash) === stored) inflight.delete(hash);
                    resolve();
                  },
                };
              }
            }
          }
          response ??= await Promise.race([
            fetchAsset(request.path, request.method, headers, requestController.signal),
            aborted,
          ]);
          progress();
          const responseHeaders: Record<string, string> = {};
          for (const name of HEADER_NAMES) {
            const value = response.headers.get(name);
            if (name === 'x-ogm-transformed-integrity' && value !== null) {
              responseHeaders[name] = value.length <= 320 && value ? value : 'invalid';
            } else if (value && value.length <= 128) responseHeaders[name] = value;
          }
          if ((response.status === 200 || response.status === 206) && !responseHeaders['x-ogm-transformed-integrity'])
            responseHeaders['x-ogm-transformed-integrity'] = 'invalid';
          if (!response.ok || request.method === 'HEAD') {
            void response.body?.cancel().catch(() => undefined);
            if (response.ok) reportProgress();
            const retryAfter = response.headers.get('retry-after');
            send({
              id: request.id,
              status: response.status,
              headers: responseHeaders,
              ...(retryAfter && retryAfter.length <= 128 ? { retryAfter } : {}),
            });
            return;
          }
          const body = await boundedBody(
            response,
            (bytes) => {
              if (reserved + bytes > 2 * request.limit || buffered + bytes > maxBufferedBytes)
                throw new Error('asset buffer limit');
              buffered += bytes;
              reserved += bytes;
            },
            progress,
            aborted,
            request.limit,
          );
          if (storeAs && response.status === 200 && responseHeaders['x-ogm-transformed-integrity'] === 'identity') {
            const { hash, done } = storeAs;
            storeAs = undefined;
            // Waiting requests read the stored copy; the frame gets its bytes without waiting for the write.
            void storeBlob(hash, body.slice(0), response.headers.get('x-ogm-asset-content-type') ?? '').finally(done);
          }
          reportProgress();
          const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join('');
          const acknowledged = new Promise<void>((resolve) => acknowledgements.set(request.id, { nonce, resolve }));
          waitingAck = true;
          activeRequest.waitingAck = true;
          send({ id: request.id, status: response.status, headers: responseHeaders, body, nonce }, [body]);
          progress();
          await Promise.race([acknowledged, aborted]);
        } catch (error) {
          if (waitingAck) stop();
          else
            send({ id: request.id, status: activeRequest.canceled ? 499 : error instanceof AssetTooLarge ? 413 : 503 });
        } finally {
          storeAs?.done();
          clearTimeout(timer);
          requestController.signal.removeEventListener('abort', onAbort);
          controller.signal.removeEventListener('abort', stopRequest);
          buffered -= reserved;
          admitted -= 2 * request.limit;
          acknowledgements.delete(request.id);
          activeRequests.delete(request.id);
          ids.delete(request.id);
          active -= 1;
          pump();
        }
      })();
    }
  };
  port.onmessage = (event: MessageEvent<unknown>) => {
    const data = event.data as (Partial<AssetRequest> & { ack?: unknown; nonce?: unknown; cancel?: unknown }) | null;
    if (data && typeof data.cancel === 'string') {
      const index = queue.findIndex((request) => request.id === data.cancel);
      if (index >= 0) {
        const [request] = queue.splice(index, 1);
        ids.delete(request!.id);
        send({ id: request!.id, status: 499 });
        pump();
      } else {
        const request = activeRequests.get(data.cancel);
        if (request) {
          request.canceled = true;
          // A transferred response must still be acknowledged before releasing its reservation.
          if (!request.waitingAck) request.controller.abort();
        }
      }
      return;
    }
    if (data && typeof data.ack === 'string' && typeof data.nonce === 'string') {
      const ack = acknowledgements.get(data.ack);
      if (ack?.nonce === data.nonce) ack.resolve();
      return;
    }
    if (
      !data ||
      typeof data.id !== 'string' ||
      data.id.length === 0 ||
      data.id.length > 64 ||
      typeof data.path !== 'string'
    )
      return;
    const path = requestPath(data.path);
    if (!path || ids.has(data.id)) return send({ id: data.id, status: 400 });
    const method = data.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') return send({ id: data.id, status: 400 });
    if (data.range !== undefined && (typeof data.range !== 'string' || method !== 'GET' || !safeRange(data.range)))
      return send({ id: data.id, status: 400 });
    if (data.limit !== undefined && typeof data.limit !== 'number') return send({ id: data.id, status: 400 });
    const limit = data.limit === undefined ? maxAssetBytes : Math.min(data.limit, maxAssetBytes);
    if (!Number.isSafeInteger(limit) || limit < 1) return send({ id: data.id, status: 400 });
    if (queue.length >= MAX_PENDING) return send({ id: data.id, status: 429 });
    ids.add(data.id);
    queue.push({ id: data.id, path, limit, method, ...(data.range ? { range: data.range } : {}) });
    pump();
  };
  port.start();
  const stop = () => {
    if (closed) return;
    try {
      port.postMessage({ type: 'closed' });
    } catch {
      // The frame may already have gone away.
    }
    closed = true;
    controller.abort();
    queue.length = 0;
    ids.clear();
    activeRequests.clear();
    acknowledgements.clear();
    port.onmessage = null;
    port.close();
  };
  return stop;
}
