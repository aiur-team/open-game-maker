import type { ReportBytes } from './asset-opening.js';

type Pending = {
  id: string;
  path: string;
  resolve: (result: AssetResult) => void;
  reject: (error: unknown) => void;
  timer?: ReturnType<typeof setTimeout>;
  limit: number;
  maximum: number;
  canceled?: boolean;
  detach?: () => void;
  method: 'GET' | 'HEAD';
  range?: string;
  onProgress?: ReportBytes;
  onQueueProgress?: () => void;
  started?: boolean;
};
export type AssetResult = { status: number; headers: Record<string, string>; body: ArrayBuffer };
export type AssetRequestOptions = {
  method: 'GET' | 'HEAD';
  range?: string;
  signal?: AbortSignal;
  maximumBytes?: number;
  onProgress?: ReportBytes;
  onQueueProgress?: () => void;
};
const MAX_IN_FLIGHT = 200;
const MAX_REQUESTS = 4096;
const REQUEST_TIMEOUT_MS = 60_000;
const CHANNEL_TIMEOUT_MS = 300_000;
const SMALL_ASSET_LIMIT = 32 * 1024 * 1024;
const LARGE_ASSET_LIMIT = 128 * 1024 * 1024;
/** A host from before the counts sends none. */
const byteCount = (value: unknown): number => (typeof value === 'number' ? value : 0);
const abortReason = (signal: AbortSignal): unknown => signal.reason ?? new DOMException('Aborted', 'AbortError');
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
// Only metadata delivered by the authenticated parent port is associated with a response body.
const transformedIntegrity = new WeakMap<ArrayBuffer, string>();
const setTransformedIntegrity = Function.prototype.call.bind(WeakMap.prototype.set) as (
  map: WeakMap<ArrayBuffer, string>,
  bytes: ArrayBuffer,
  value: string,
) => void;
const getTransformedIntegrity = Function.prototype.call.bind(WeakMap.prototype.get) as (
  map: WeakMap<ArrayBuffer, string>,
  bytes: ArrayBuffer,
) => string | undefined;
export const transformedIntegrityFor = (bytes: ArrayBuffer): string | undefined =>
  getTransformedIntegrity(transformedIntegrity, bytes);
/** Private adapters must verify the delivered bytes, not a server-supplied transformation claim. */
export const requireExactIntegrity = (bytes: ArrayBuffer): void =>
  setTransformedIntegrity(transformedIntegrity, bytes, 'identity');
export class AssetResponseError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter?: string,
  ) {
    super('Asset unavailable');
  }
}
/** Read bytes over the port given to one opaque game frame. */
export function createAssetClient(port: MessagePort): {
  read(path: string, maximumBytes?: number, signal?: AbortSignal): Promise<ArrayBuffer>;
  request(path: string, options: AssetRequestOptions): Promise<AssetResult>;
  close(): void;
} {
  // The game shares this realm. Capture methods before it can replace the port prototype.
  const postMessage = port.postMessage.bind(port);
  const closePort = port.close.bind(port);
  const startPort = port.start.bind(port);
  const dataGetter = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')?.get;
  if (!dataGetter) throw new Error('MessageEvent data getter unavailable');
  const readEventData = Function.prototype.call.bind(dataGetter) as (event: MessageEvent<unknown>) => unknown;
  const setPrototype = Object.setPrototypeOf.bind(Object);
  const hasOwn = Function.prototype.call.bind(Object.prototype.hasOwnProperty) as (
    value: object,
    key: string,
  ) => boolean;
  const mapGet = Function.prototype.call.bind(Map.prototype.get) as (
    map: Map<string, Pending>,
    key: string,
  ) => Pending | undefined;
  const mapSet = Function.prototype.call.bind(Map.prototype.set) as (
    map: Map<string, Pending>,
    key: string,
    value: Pending,
  ) => void;
  const mapHas = Function.prototype.call.bind(Map.prototype.has) as (map: Map<string, Pending>, key: string) => boolean;
  const mapDelete = Function.prototype.call.bind(Map.prototype.delete) as (
    map: Map<string, Pending>,
    key: string,
  ) => boolean;
  const mapClear = Function.prototype.call.bind(Map.prototype.clear) as (map: Map<string, Pending>) => void;
  const mapForEach = Function.prototype.call.bind(Map.prototype.forEach) as (
    map: Map<string, Pending>,
    callback: (value: Pending) => void,
  ) => void;
  const sizeGetter = Object.getOwnPropertyDescriptor(Map.prototype, 'size')?.get;
  if (!sizeGetter) throw new Error('Map size getter unavailable');
  const mapSize = Function.prototype.call.bind(sizeGetter) as (map: Map<string, Pending>) => number;
  const queuePush = Function.prototype.call.bind(Array.prototype.push) as (items: Pending[], value: Pending) => number;
  const queueShift = Function.prototype.call.bind(Array.prototype.shift) as (items: Pending[]) => Pending | undefined;
  const queueUnshift = Function.prototype.call.bind(Array.prototype.unshift) as (
    items: Pending[],
    value: Pending,
  ) => number;
  const queueIndex = Function.prototype.call.bind(Array.prototype.indexOf) as (
    items: Pending[],
    value: Pending,
  ) => number;
  const pending = new Map<string, Pending>();
  const queue: Pending[] = [];
  setPrototype(queue, null);
  let sequence = 0;
  let closed = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const fail = (request: Pending) => request.reject(new Error('Asset channel closed'));
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    closePort();
    mapForEach(pending, (request) => {
      clearTimeout(request.timer);
      request.detach?.();
      if (!request.canceled) fail(request);
    });
    for (let index = 0; index < queue.length; index += 1) {
      const request = queue[index]!;
      request.detach?.();
      if (!request.canceled) fail(request);
    }
    mapClear(pending);
    queue.length = 0;
  };
  const watch = () => {
    clearTimeout(watchdog);
    watchdog = mapSize(pending) || queue.length ? setTimeout(close, CHANNEL_TIMEOUT_MS) : undefined;
  };
  const pump = () => {
    while (!closed && mapSize(pending) < MAX_IN_FLIGHT && queue.length) {
      const request = queueShift(queue)!;
      mapSet(pending, request.id, request);
      try {
        postMessage({
          id: request.id,
          path: request.path,
          limit: request.limit,
          method: request.method,
          ...(request.range ? { range: request.range } : {}),
        });
      } catch {
        close();
        return;
      }
    }
    if (!watchdog && mapSize(pending)) watch();
  };
  port.onmessage = (event: MessageEvent<unknown>) => {
    if (closed) return;
    const data = readEventData(event) as Record<string, unknown> | null;
    if (data?.type === 'closed') return close();
    if (!data || typeof data.id !== 'string') return;
    const request = mapGet(pending, data.id);
    if (!request) return;
    if (data.type === 'started' || data.type === 'progress') {
      request.started = true;
      clearTimeout(request.timer);
      request.timer = setTimeout(close, REQUEST_TIMEOUT_MS);
      watch();
      try {
        const onProgress = request.onProgress;
        onProgress?.(byteCount(data.received), byteCount(data.size));
      } catch {
        // A consumer's progress callback cannot disrupt the private channel.
      }
      const notifyWaiting = (waiting: Pending) => {
        if (waiting.started || waiting.canceled) return;
        try {
          const onQueueProgress = waiting.onQueueProgress;
          onQueueProgress?.();
        } catch {
          // Keep the private channel usable if a progress callback fails.
        }
      };
      mapForEach(pending, notifyWaiting);
      for (let index = 0; index < queue.length; index += 1) notifyWaiting(queue[index]!);
      return;
    }
    mapDelete(pending, data.id);
    clearTimeout(request.timer);
    if (!request.canceled && data.status === 413 && request.limit < request.maximum) {
      request.limit = request.maximum;
      request.started = false;
      queueUnshift(queue, request);
      watch();
      pump();
      return;
    }
    request.detach?.();
    const headers: Record<string, string> = {};
    if (data.headers && typeof data.headers === 'object') {
      for (const name of HEADER_NAMES) {
        const value = Reflect.get(data.headers, name);
        if (name === 'x-ogm-transformed-integrity' && value !== undefined) {
          headers[name] = typeof value === 'string' && value.length <= 320 && value ? value : 'invalid';
        } else if (typeof value === 'string' && value.length <= 128) headers[name] = value;
      }
    }
    if (typeof data.retryAfter === 'string' && !headers['retry-after']) headers['retry-after'] = data.retryAfter;
    if (
      (data.status === 200 || data.status === 206) &&
      typeof data.nonce === 'string' &&
      Object.prototype.toString.call(data.body) === '[object ArrayBuffer]'
    ) {
      try {
        const proof = headers['x-ogm-transformed-integrity'] ?? 'invalid';
        setTransformedIntegrity(transformedIntegrity, data.body as ArrayBuffer, proof);
        postMessage({ ack: data.id, nonce: data.nonce });
      } catch {
        if (!request.canceled) request.reject(new Error('Asset channel closed'));
        close();
        return;
      }
      if (!request.canceled) request.resolve({ status: data.status, headers, body: data.body as ArrayBuffer });
    } else if (request.canceled) {
      // A canceled request remains in the map until the broker settles it. A response already in transit is acknowledged above.
    } else if (request.method === 'HEAD' && data.status === 200) {
      request.resolve({ status: 200, headers, body: new ArrayBuffer(0) });
    } else if (
      typeof data.status === 'number' &&
      Number.isInteger(data.status) &&
      data.status >= 400 &&
      data.status <= 599
    )
      request.resolve({ status: data.status, headers, body: new ArrayBuffer(0) });
    else request.reject(new Error('Asset unavailable'));
    watch();
    pump();
  };
  startPort();
  const enqueue = (path: string, maximumBytes: number, options: AssetRequestOptions): Promise<AssetResult> => {
    const { method, range, signal } = options;
    if (closed) return Promise.reject(new Error('Asset channel closed'));
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    if (method !== 'GET' && method !== 'HEAD') return Promise.reject(new Error('Invalid method'));
    if (range !== undefined && (method !== 'GET' || !safeRange(range)))
      return Promise.reject(new Error('Invalid range'));
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || maximumBytes > LARGE_ASSET_LIMIT)
      return Promise.reject(new Error('Invalid asset size limit'));
    if (mapSize(pending) + queue.length >= MAX_REQUESTS) return Promise.reject(new Error('Too many asset requests'));
    const id = String(sequence++);
    const onProgress = hasOwn(options, 'onProgress') ? options.onProgress : undefined;
    const onQueueProgress = hasOwn(options, 'onQueueProgress') ? options.onQueueProgress : undefined;
    return new Promise<AssetResult>((resolve, reject) => {
      const request: Pending = {
        id,
        path,
        resolve,
        reject,
        limit: Math.min(SMALL_ASSET_LIMIT, maximumBytes),
        maximum: maximumBytes,
        method,
        ...(range ? { range } : {}),
        ...(onProgress ? { onProgress } : {}),
        ...(onQueueProgress ? { onQueueProgress } : {}),
      };
      setPrototype(request, null);
      if (signal) {
        const abort = () => {
          if (request.canceled) return;
          request.canceled = true;
          request.detach?.();
          reject(abortReason(signal));
          const index = queueIndex(queue, request);
          if (index >= 0) {
            for (let cursor = index; cursor < queue.length - 1; cursor += 1) queue[cursor] = queue[cursor + 1]!;
            queue.length -= 1;
            watch();
            pump();
          } else if (mapHas(pending, id)) {
            try {
              postMessage({ cancel: id });
            } catch {
              close();
            }
          }
        };
        signal.addEventListener('abort', abort, { once: true });
        request.detach = () => signal.removeEventListener('abort', abort);
      }
      queuePush(queue, request);
      pump();
    });
  };
  return {
    async read(path, maximumBytes = LARGE_ASSET_LIMIT, signal) {
      const result = await enqueue(path, maximumBytes, { method: 'GET', ...(signal ? { signal } : {}) });
      if (result.status !== 200) throw new AssetResponseError(result.status, result.headers['retry-after']);
      return result.body;
    },
    request(path, options) {
      return enqueue(path, options.maximumBytes ?? LARGE_ASSET_LIMIT, options);
    },
    close,
  };
}
