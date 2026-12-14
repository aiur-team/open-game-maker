import type { AssetRequestOptions, AssetResult } from './asset-client.js';
import { init as moduleLexerReady, parse as parseModule } from 'es-module-lexer';

type Reader = { request(path: string, options: AssetRequestOptions): Promise<AssetResult> };
type PendingFetch = {
  abort: AbortController;
  timer: ReturnType<typeof setTimeout>;
  started: boolean;
  expire: () => void;
};
type Entry = {
  worker: Worker;
  abort: AbortController;
  url: string;
  timer: ReturnType<typeof setTimeout>;
  control?: MessagePort;
  stopRequests?: () => void;
};
const MAX_WORKERS = 16;
const MAX_SCRIPT_BYTES = 16 * 1024 * 1024;
const START_TIMEOUT_MS = 30_000;
const QUEUE_TIMEOUT_MS = 300_000;
const TRANSFER_IDLE_TIMEOUT_MS = 60_000;

/**
 * Experimental worker adapter. Authenticated module sources must be self-contained
 * and cannot use imports or import.meta. Requires an opaque frame with blob-only
 * worker/script sources and blob/data-only connect sources. Worker-side GET/HEAD
 * requests use the private control channel; imports remain unsupported.
 */
export function installAssetWorkers(rootUrl: string, client: Reader): { dispose(): void } {
  const root = new URL(rootUrl);
  if (
    !['http:', 'https:'].includes(root.protocol) ||
    !root.pathname.endsWith('/') ||
    root.search ||
    root.hash ||
    root.username ||
    root.password
  )
    throw new TypeError('invalid worker root');
  const NativeWorker = globalThis.Worker;
  const NativeBlob = Blob;
  const NativeAbortController = AbortController;
  const NativeMessageChannel = MessageChannel;
  const NativeMap = Map;
  const NativeUint8Array = Uint8Array;
  const NativeTextDecoder = TextDecoder;
  const decode = Function.prototype.call.bind(NativeTextDecoder.prototype.decode) as (
    decoder: TextDecoder,
    input: ArrayBuffer,
  ) => string;
  const iteratorSymbol: typeof Symbol.iterator = Symbol.iterator;
  const URLClass = URL;
  const createUrl = URL.createObjectURL.bind(URL);
  const revokeUrl = URL.revokeObjectURL.bind(URL);
  const random = crypto.getRandomValues.bind(crypto);
  const send = Function.prototype.call.bind(NativeWorker.prototype.postMessage) as (
    worker: Worker,
    message: unknown,
    transfer: Transferable[],
  ) => void;
  const terminate = Function.prototype.call.bind(NativeWorker.prototype.terminate) as (worker: Worker) => void;
  const dispatch = Function.prototype.call.bind(EventTarget.prototype.dispatchEvent) as (
    worker: Worker,
    event: Event,
  ) => boolean;
  const addListener = Function.prototype.call.bind(EventTarget.prototype.addEventListener) as (
    worker: EventTarget,
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions,
  ) => void;
  const port1Getter = Object.getOwnPropertyDescriptor(NativeMessageChannel.prototype, 'port1')?.get;
  const port2Getter = Object.getOwnPropertyDescriptor(NativeMessageChannel.prototype, 'port2')?.get;
  const eventDataGetter = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')?.get;
  if (!port1Getter || !port2Getter || !eventDataGetter) throw new Error('worker channel primitives unavailable');
  const port1 = Function.prototype.call.bind(port1Getter) as (channel: MessageChannel) => MessagePort;
  const port2 = Function.prototype.call.bind(port2Getter) as (channel: MessageChannel) => MessagePort;
  const eventData = Function.prototype.call.bind(eventDataGetter) as (event: MessageEvent) => unknown;
  const startPort = Function.prototype.call.bind(MessagePort.prototype.start) as (port: MessagePort) => void;
  const closePort = Function.prototype.call.bind(MessagePort.prototype.close) as (port: MessagePort) => void;
  const postPort = Function.prototype.call.bind(MessagePort.prototype.postMessage) as (
    port: MessagePort,
    value: unknown,
    transfer?: Transferable[],
  ) => void;
  const sizeGetter = Object.getOwnPropertyDescriptor(Set.prototype, 'size')?.get;
  if (!sizeGetter) throw new Error('worker set primitive unavailable');
  const setSize = Function.prototype.call.bind(sizeGetter) as (set: Set<Entry>) => number;
  const setAdd = Function.prototype.call.bind(Set.prototype.add) as (set: Set<Entry>, entry: Entry) => void;
  const setHas = Function.prototype.call.bind(Set.prototype.has) as (set: Set<Entry>, entry: Entry) => boolean;
  const setDelete = Function.prototype.call.bind(Set.prototype.delete) as (set: Set<Entry>, entry: Entry) => boolean;
  const setForEach = Function.prototype.call.bind(Set.prototype.forEach) as (
    set: Set<Entry>,
    callback: (entry: Entry) => void,
  ) => void;
  const mapGet = Function.prototype.call.bind(Map.prototype.get) as (
    map: Map<string, PendingFetch>,
    id: string,
  ) => PendingFetch | undefined;
  const mapSet = Function.prototype.call.bind(Map.prototype.set) as (
    map: Map<string, PendingFetch>,
    id: string,
    value: PendingFetch,
  ) => void;
  const mapDelete = Function.prototype.call.bind(Map.prototype.delete) as (
    map: Map<string, PendingFetch>,
    id: string,
  ) => boolean;
  const mapForEach = Function.prototype.call.bind(Map.prototype.forEach) as (
    map: Map<string, PendingFetch>,
    callback: (value: PendingFetch, key: string) => void,
  ) => void;
  const promiseThen = Function.prototype.call.bind(Promise.prototype.then) as (
    promise: Promise<AssetResult>,
    success: (result: AssetResult) => void,
    failure: () => void,
  ) => Promise<unknown>;
  const promiseThenVoid = Function.prototype.call.bind(Promise.prototype.then) as (
    promise: Promise<void>,
    success: () => void,
    failure: () => void,
  ) => Promise<unknown>;
  const ErrorEventClass = ErrorEvent;
  const request = client.request.bind(client);
  const entries = new Set<Entry>();
  let disposed = false;
  // Do not expose the bootstrap source or transferred control port through a
  // game-patched Array iterator when WebIDL converts these sequences.
  const sequence = <T>(items: T[]): Iterable<T> => ({
    [iteratorSymbol]() {
      let index = 0;
      return {
        next() {
          return index < items.length
            ? { done: false as const, value: items[index++]! }
            : { done: true as const, value: undefined };
        },
      };
    },
  });

  const cleanup = (entry: Entry, stop: boolean) => {
    if (!setDelete(entries, entry)) return;
    clearTimeout(entry.timer);
    entry.abort.abort();
    entry.stopRequests?.();
    if (entry.url) revokeUrl(entry.url);
    if (entry.control) closePort(entry.control);
    if (stop) terminate(entry.worker);
  };
  const fail = (entry: Entry) => {
    if (!setHas(entries, entry)) return;
    cleanup(entry, false);
    try {
      dispatch(entry.worker, new ErrorEventClass('error', { message: 'Authenticated worker unavailable' }));
    } finally {
      terminate(entry.worker);
    }
  };

  function AssetWorker(this: Worker, source: string | URL, options?: WorkerOptions): Worker {
    if (!new.target) throw new TypeError('Worker requires new');
    if (disposed) throw new Error('worker adapter disposed');
    const address = new URLClass(String(source), root);
    if (address.protocol === 'blob:' || address.protocol === 'data:') {
      if (options?.type === 'module') throw new TypeError('module worker requires an authenticated source');
      return new NativeWorker(address, options);
    }
    if (
      address.origin !== root.origin ||
      address.username ||
      address.password ||
      !address.pathname.startsWith(root.pathname) ||
      /%2f|%5c/iu.test(address.pathname) ||
      address.search ||
      address.hash ||
      (options?.type !== undefined && options.type !== 'classic' && options.type !== 'module')
    )
      throw new TypeError('unsupported worker URL');
    const path = address.pathname.slice(root.pathname.length);
    if (
      !path ||
      path.split('/').some((part) => {
        const decoded = decodeURIComponent(part);
        return !decoded || decoded === '.' || decoded === '..' || /[/\\\0]/u.test(decoded);
      })
    )
      throw new TypeError('invalid worker path');
    if (setSize(entries) >= MAX_WORKERS) throw new Error('worker limit exceeded');
    const bytes = random(new NativeUint8Array(16));
    const hex = '0123456789abcdef';
    let secret = '';
    for (let index = 0; index < 16; index += 1) secret += hex[bytes[index]! >> 4] + hex[bytes[index]! & 15];
    const isModule = options?.type === 'module';
    const parts = sequence([workerBootstrap(secret, isModule)]) as unknown as BlobPart[];
    const url = createUrl(new NativeBlob(parts, { type: 'text/javascript' }));
    let worker: Worker;
    try {
      // Chromium rejects opaque-origin Blob module workers; a classic bootstrap
      // can dynamically import the validated Blob module within the worker.
      worker = new NativeWorker(url, isModule ? { ...options, type: 'classic' } : options);
    } catch (error) {
      revokeUrl(url);
      throw error;
    }
    const abort = new NativeAbortController();
    const entry: Entry = { worker, abort, url, timer: setTimeout(() => fail(entry), QUEUE_TIMEOUT_MS) };
    setAdd(entries, entry);
    Object.defineProperty(worker, 'terminate', { configurable: true, value: () => cleanup(entry, true) });
    addListener(
      worker,
      'error',
      () => {
        if (!entry.url || !setHas(entries, entry)) return;
        cleanup(entry, false);
        // Let the browser finish dispatching its error to the caller before terminating the worker.
        setTimeout(() => terminate(worker), 0);
      },
      { once: true },
    );
    let pending: Promise<AssetResult>;
    try {
      pending = request(path, {
        method: 'GET',
        maximumBytes: MAX_SCRIPT_BYTES,
        signal: abort.signal,
        onProgress: () => {
          if (!setHas(entries, entry)) return;
          clearTimeout(entry.timer);
          entry.timer = setTimeout(() => fail(entry), TRANSFER_IDLE_TIMEOUT_MS);
        },
        onQueueProgress: () => {
          if (!setHas(entries, entry)) return;
          clearTimeout(entry.timer);
          entry.timer = setTimeout(() => fail(entry), QUEUE_TIMEOUT_MS);
        },
      });
    } catch {
      queueMicrotask(() => fail(entry));
      return worker;
    }
    let delivered = false;
    try {
      void promiseThen(
        pending,
        (result) => {
          if (delivered) return;
          delivered = true;
          if (!setHas(entries, entry)) return;
          clearTimeout(entry.timer);
          entry.timer = setTimeout(() => fail(entry), START_TIMEOUT_MS);
          try {
            if (
              result.status !== 200 ||
              !(result.body instanceof ArrayBuffer) ||
              result.body.byteLength > MAX_SCRIPT_BYTES
            )
              throw new Error('worker unavailable');
            const deliver = () => {
              if (!setHas(entries, entry)) return;
              try {
                const channel = new NativeMessageChannel();
                const control = port1(channel);
                const peer = port2(channel);
                entry.control = control;
                const pending = new NativeMap<string, PendingFetch>();
                let count = 0;
                const noteWaitingProgress = () =>
                  mapForEach(pending, (item, id) => {
                    if (item.started) return;
                    clearTimeout(item.timer);
                    item.timer = setTimeout(item.expire, QUEUE_TIMEOUT_MS);
                    reply({ type: 'fetch-queued', id });
                  });
                const settle = (id: string) => {
                  const item = mapGet(pending, id);
                  if (!item) return false;
                  clearTimeout(item.timer);
                  mapDelete(pending, id);
                  count--;
                  return true;
                };
                entry.stopRequests = () =>
                  mapForEach(pending, (item) => {
                    clearTimeout(item.timer);
                    item.abort.abort();
                  });
                const reply = (value: unknown, transfer?: Transferable[]) => {
                  try {
                    postPort(control, value, transfer);
                  } catch {
                    cleanup(entry, true);
                  }
                };
                addListener(control, 'message', ((event: MessageEvent) => {
                  const data = eventData(event) as {
                    type?: unknown;
                    id?: unknown;
                    url?: unknown;
                    method?: unknown;
                    range?: unknown;
                  } | null;
                  if (data?.type === 'closed') cleanup(entry, false);
                  else if (data?.type === 'failed') fail(entry);
                  else if (data?.type === 'ready' && setHas(entries, entry)) {
                    clearTimeout(entry.timer);
                    if (entry.url) revokeUrl(entry.url);
                    entry.url = '';
                  } else if (data?.type === 'cancel' && typeof data.id === 'string') {
                    const item = mapGet(pending, data.id);
                    if (item && settle(data.id)) item.abort.abort();
                  } else if (data?.type === 'fetch' && typeof data.id === 'string') {
                    const id = data.id;
                    const reject = () => reply({ type: 'fetch-error', id });
                    if (
                      !/^[0-9]{1,12}$/u.test(id) ||
                      mapGet(pending, id) ||
                      count >= 8 ||
                      typeof data.url !== 'string' ||
                      data.url.length > 4096 ||
                      (data.method !== 'GET' && data.method !== 'HEAD') ||
                      (data.range !== undefined &&
                        (typeof data.range !== 'string' ||
                          data.range.length > 128 ||
                          !/^bytes=(?:\d+-\d*|-\d+)$/u.test(data.range)))
                    )
                      return reject();
                    let target: URL;
                    try {
                      target = new URLClass(data.url, address);
                    } catch {
                      return reject();
                    }
                    if (
                      target.origin !== root.origin ||
                      target.username ||
                      target.password ||
                      target.search ||
                      target.hash ||
                      /%2f|%5c/iu.test(target.pathname)
                    )
                      return reject();
                    const shared = /^\/a\/([0-9a-f]{64}\.[a-z0-9]{1,12})$/u.exec(target.pathname);
                    const assetPath = shared
                      ? `a/${shared[1]}`
                      : target.pathname.startsWith(root.pathname)
                        ? target.pathname.slice(root.pathname.length)
                        : '';
                    try {
                      if (
                        !assetPath ||
                        assetPath.split('/').some((part) => {
                          const decoded = decodeURIComponent(part);
                          return !decoded || decoded === '.' || decoded === '..' || /[/\\\0]/u.test(decoded);
                        })
                      )
                        return reject();
                    } catch {
                      return reject();
                    }
                    const abort = new NativeAbortController();
                    const expire = () => {
                      if (settle(id)) {
                        abort.abort();
                        reject();
                      }
                    };
                    const timer = setTimeout(expire, QUEUE_TIMEOUT_MS);
                    mapSet(pending, id, { abort, timer, started: false, expire });
                    count++;
                    try {
                      const pendingResult = request(assetPath, {
                        method: data.method,
                        maximumBytes: MAX_SCRIPT_BYTES,
                        signal: abort.signal,
                        onProgress: () => {
                          const item = mapGet(pending, id);
                          if (!item) return;
                          item.started = true;
                          clearTimeout(item.timer);
                          item.timer = setTimeout(expire, TRANSFER_IDLE_TIMEOUT_MS);
                          noteWaitingProgress();
                          reply({ type: 'fetch-progress', id });
                        },
                        onQueueProgress: () => {
                          const item = mapGet(pending, id);
                          if (!item || item.started) return;
                          clearTimeout(item.timer);
                          item.timer = setTimeout(expire, QUEUE_TIMEOUT_MS);
                          reply({ type: 'fetch-queued', id });
                        },
                        ...(typeof data.range === 'string' ? { range: data.range } : {}),
                      });
                      void promiseThen(
                        pendingResult,
                        (result) => {
                          if (!settle(id) || !setHas(entries, entry)) return;
                          if (
                            !(result.body instanceof ArrayBuffer) ||
                            result.body.byteLength > MAX_SCRIPT_BYTES ||
                            ![200, 206, 404, 416, 429, 503].includes(result.status)
                          )
                            return reject();
                          const headers: Record<string, string> = {};
                          for (const name of [
                            'content-length',
                            'content-range',
                            'accept-ranges',
                            'retry-after',
                            'x-ogm-asset-content-type',
                          ]) {
                            const value = result.headers[name];
                            if (typeof value === 'string' && value.length <= 128) headers[name] = value;
                          }
                          reply(
                            { type: 'fetch-result', id, status: result.status, headers, body: result.body },
                            sequence<Transferable>([result.body]) as unknown as Transferable[],
                          );
                        },
                        () => {
                          if (settle(id)) reject();
                        },
                      );
                    } catch {
                      if (settle(id)) reject();
                    }
                  }
                }) as EventListener);
                startPort(control);
                const transfer = sequence<Transferable>([result.body, peer]) as unknown as Transferable[];
                send(worker, { __ogmWorkerBootstrap: secret, source: result.body, base: address.href }, transfer);
              } catch {
                fail(entry);
              }
            };
            if (isModule) {
              const validate = async () => {
                await moduleLexerReady;
                const source = decode(new NativeTextDecoder('utf-8', { fatal: true }), result.body);
                if (parseModule(source)[0].length) throw new Error('module worker imports unsupported');
              };
              void promiseThenVoid(validate(), deliver, () => fail(entry));
            } else deliver();
          } catch {
            fail(entry);
          }
        },
        () => fail(entry),
      );
    } catch {
      queueMicrotask(() => fail(entry));
    }
    return worker;
  }
  AssetWorker.prototype = NativeWorker.prototype;
  Object.setPrototypeOf(AssetWorker, NativeWorker);
  const installed = AssetWorker as unknown as typeof Worker;
  globalThis.Worker = installed;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      setForEach(entries, (entry) => cleanup(entry, true));
      if (globalThis.Worker === installed) globalThis.Worker = NativeWorker;
    },
  };
}

/** Source for the one-shot worker bootstrap, exposed for synthetic protocol tests. */
export function workerBootstrap(secret: string, module = false): string {
  if (typeof secret !== 'string' || secret.length !== 32) throw new TypeError('invalid worker secret');
  for (let index = 0; index < secret.length; index += 1) {
    const char = secret[index]!;
    if ((char < '0' || char > '9') && (char < 'a' || char > 'f')) throw new TypeError('invalid worker secret');
  }
  return `(() => {
  const key = "${secret}";
  const queue = [];
  let bytes = 0;
  let ports = 0;
  const run = importScripts.bind(self);
  const makeUrl = URL.createObjectURL.bind(URL);
  const dropUrl = URL.revokeObjectURL.bind(URL);
  const halt = () => { self.close(); throw new Error('worker message queue limit exceeded'); };
  const size = (value, seen, depth) => {
    if (depth > 32) throw new Error('worker message too deep');
    if (value == null || typeof value === 'boolean' || typeof value === 'number') return 8;
    if (typeof value === 'string') return value.length * 2;
    if (typeof value !== 'object') throw new Error('unsupported worker message');
    if (seen.has(value)) return 0;
    seen.add(value);
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return 32 + size(value.buffer, seen, depth);
    if ((typeof OffscreenCanvas === 'function' && value instanceof OffscreenCanvas) ||
        (typeof ImageBitmap === 'function' && value instanceof ImageBitmap))
      return 64 + 4 * value.width * value.height;
    if (value instanceof Blob) return value.size;
    if (value instanceof MessagePort) return 64;
    if (Array.isArray(value)) return value.reduce((sum, item) => sum + size(item, seen, depth + 1), 0);
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
      throw new Error('unsupported worker message');
    let total = 0;
    for (const [name, item] of Object.entries(value)) total += name.length * 2 + size(item, seen, depth + 1);
    return total;
  };
  const receive = event => {
    event.stopImmediatePropagation();
    if (event.data && event.data.__ogmWorkerBootstrap === key && event.data.source instanceof ArrayBuffer && event.ports.length === 1) {
      ${module ? '' : "self.removeEventListener('message', receive);"}
      const source = makeUrl(new Blob([event.data.source], { type: 'text/javascript' }));
      const control = event.ports[0];
      const notify = control.postMessage.bind(control);
      const closeControl = control.close.bind(control);
      const nativeClose = self.close.bind(self);
      const base = event.data.base;
      const NativeURL = URL;
      const NativeRequest = Request;
      const NativeResponse = Response;
      const NativeHeaders = Headers;
      const NativePromise = Promise;
      const now = Date.now.bind(Date);
      const withUrl = (response, url) => {
        const clone = response.clone.bind(response);
        Object.defineProperties(response, {
          url: { value: url, configurable: true },
          clone: { value: () => withUrl(clone(), url), configurable: true },
        });
        return response;
      };
      const nativeFetch = fetch.bind(self);
      const readData = Function.prototype.call.bind(Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data').get);
      const pending = new Map();
      const get = Function.prototype.call.bind(Map.prototype.get);
      const set = Function.prototype.call.bind(Map.prototype.set);
      const remove = Function.prototype.call.bind(Map.prototype.delete);
      const addEvent = Function.prototype.call.bind(EventTarget.prototype.addEventListener);
      const removeEvent = Function.prototype.call.bind(EventTarget.prototype.removeEventListener);
      const waiting = [];
      const shift = Function.prototype.call.bind(Array.prototype.shift);
      const splice = Function.prototype.call.bind(Array.prototype.splice);
      const indexOf = Function.prototype.call.bind(Array.prototype.indexOf);
      let active = 0;
      let totalPending = 0;
      let next = 0;
      let lastQueueRefresh = -Infinity;
      const settle = id => {
        const item = get(pending, id);
        if (!item) return null;
        remove(pending, id);
        totalPending--;
        clearTimeout(item.timer);
        removeEvent(item.signal, 'abort', item.abort);
        if (item.started) active--;
        else { const index = indexOf(waiting, id); if (index >= 0) splice(waiting, index, 1); }
        return item;
      };
      const noteWaitingProgress = () => {
        const current = now();
        if (current - lastQueueRefresh < 1000) return;
        lastQueueRefresh = current;
        for (let i = 0; i < waiting.length; i++) {
          const item = get(pending, waiting[i]);
          if (item) { clearTimeout(item.timer); item.timer = setTimeout(item.expire, 305000); }
        }
      };
      const pump = () => {
        while (active < 8 && waiting.length) {
          const id = shift(waiting);
          const item = get(pending, id);
          if (!item) continue;
          item.started = true;
          active++;
          try { notify({ type: 'fetch', id, url: item.url, method: item.method, ...(item.range ? { range: item.range } : {}) }); }
          catch { item.abort(); }
        }
      };
      control.onmessage = message => {
        const data = readData(message);
        if (!data || typeof data.id !== 'string') return;
        if (data.type === 'fetch-progress' || data.type === 'fetch-queued') {
          const current = get(pending, data.id);
          if (current) {
            clearTimeout(current.timer);
            current.timer = setTimeout(current.expire, data.type === 'fetch-progress' ? 65000 : 305000);
          }
          noteWaitingProgress();
          return;
        }
        const item = settle(data.id);
        if (!item) return;
        noteWaitingProgress();
        pump();
        if (data.type !== 'fetch-result') return item.reject(new TypeError('Worker asset unavailable'));
        try {
          const headers = new NativeHeaders();
          for (const name of ['content-length', 'content-range', 'accept-ranges', 'retry-after']) {
            if (typeof data.headers?.[name] === 'string') headers.set(name, data.headers[name]);
          }
          if (typeof data.headers?.['x-ogm-asset-content-type'] === 'string')
            headers.set('content-type', data.headers['x-ogm-asset-content-type']);
          item.resolve(withUrl(new NativeResponse(item.method === 'HEAD' || data.status >= 400 ? null : data.body, { status: data.status, headers }), item.url));
        } catch { item.reject(new TypeError('Worker asset unavailable')); }
      };
      control.start();
      const assetFetch = (input, init) => {
        try {
          const original = input instanceof NativeRequest ? input : new NativeURL(String(input), base);
          const request = new NativeRequest(original, init);
          const url = new NativeURL(request.url);
          if (url.protocol === 'blob:' || url.protocol === 'data:') return nativeFetch(request);
          url.hash = '';
          if (!['GET', 'HEAD'].includes(request.method) || request.integrity || totalPending >= 256)
            return NativePromise.reject(new TypeError('Unsupported worker request'));
          if (request.signal.aborted) return NativePromise.reject(request.signal.reason);
          let range;
          for (const [name, value] of request.headers) {
            if (name !== 'range' || request.method !== 'GET' || !/^bytes=(?:\\d+-\\d*|-\\d+)$/.test(value))
              return NativePromise.reject(new TypeError('Unsupported worker request header'));
            range = value;
          }
          if (next >= 1000000000000) return NativePromise.reject(new TypeError('Worker request limit'));
          const id = String(next++);
          return new NativePromise((resolve, reject) => {
            const abort = () => {
              const item = settle(id);
              if (!item) return;
              if (item.started) try { notify({ type: 'cancel', id }); } catch {}
              reject(request.signal.reason);
              pump();
            };
            const expire = () => {
              const item = settle(id);
              if (!item) return;
              if (item.started) try { notify({ type: 'cancel', id }); } catch {}
              reject(new TypeError('Worker request timed out'));
              pump();
            };
            const timer = setTimeout(expire, 305000);
            set(pending, id, { resolve, reject, timer, expire, signal: request.signal, abort, method: request.method, url: url.href, range, started: false });
            totalPending++;
            addEvent(request.signal, 'abort', abort, { once: true });
            waiting[waiting.length] = id;
            pump();
          });
        } catch (error) { return NativePromise.reject(error); }
      };
      Object.defineProperty(self, 'fetch', { value: assetFetch, writable: false, configurable: false });
      Object.defineProperty(self, 'close', { value: () => {
        try { notify({ type: 'closed' }); } finally { closeControl(); nativeClose(); }
      }, writable: false, configurable: false });
      for (const name of ['importScripts', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport'])
        Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
      ${
        module
          ? `
      const eventPrototype = EventTarget.prototype;
      const ownAdd = Object.getOwnPropertyDescriptor(eventPrototype, 'addEventListener');
      const ownRemove = Object.getOwnPropertyDescriptor(eventPrototype, 'removeEventListener');
      let owner = self;
      let messageDescriptor;
      while (owner && !(messageDescriptor = Object.getOwnPropertyDescriptor(owner, 'onmessage'))) owner = Object.getPrototypeOf(owner);
      if (!ownAdd || !ownRemove || !messageDescriptor || !messageDescriptor.get || !messageDescriptor.set || !messageDescriptor.configurable) throw new Error('worker message handler unavailable');
      const nativeAdd = ownAdd.value;
      const nativeRemoveEvent = ownRemove.value;
      const nativeRemove = self.removeEventListener.bind(self);
      const nativeDispatch = self.dispatchEvent.bind(self);
      const NativeMessageEvent = MessageEvent;
      const schedule = queueMicrotask.bind(self);
      const listeners = [];
      let flushed = false;
      const flush = () => {
        if (flushed) return;
        flushed = true;
        nativeRemove('message', receive);
        if (Object.getOwnPropertyDescriptor(eventPrototype, 'addEventListener')?.value === interceptAdd)
          Object.defineProperty(eventPrototype, 'addEventListener', ownAdd);
        if (Object.getOwnPropertyDescriptor(eventPrototype, 'removeEventListener')?.value === interceptRemove)
          Object.defineProperty(eventPrototype, 'removeEventListener', ownRemove);
        if (Object.getOwnPropertyDescriptor(owner, 'onmessage')?.set === setMessage)
          Object.defineProperty(owner, 'onmessage', messageDescriptor);
        for (const saved of queue) nativeDispatch(new NativeMessageEvent('message', saved));
        queue.length = 0;
      };
      const maybeFlush = () => {
        if (typeof messageDescriptor.get.call(self) === 'function' || listeners.some(item => !item.signal?.aborted)) flush();
      };
      const captureOf = options => typeof options === 'boolean' ? options : Boolean(options?.capture);
      const interceptAdd = function(type, listener, options) {
        nativeAdd.call(this, type, listener, options);
        if (this === self && String(type) === 'message' && listener && !options?.signal?.aborted) {
          const capture = captureOf(options);
          if (!listeners.some(item => item.listener === listener && item.capture === capture)) listeners.push({ listener, capture, signal: options?.signal });
          schedule(maybeFlush);
        }
      };
      const interceptRemove = function(type, listener, options) {
        nativeRemoveEvent.call(this, type, listener, options);
        if (this === self && String(type) === 'message') {
          const capture = captureOf(options);
          const index = listeners.findIndex(item => item.listener === listener && item.capture === capture);
          if (index >= 0) listeners.splice(index, 1);
        }
      };
      const setMessage = function(value) {
        messageDescriptor.set.call(this, value);
        if (this === self && typeof value === 'function') schedule(maybeFlush);
      };
      Object.defineProperty(eventPrototype, 'addEventListener', { ...ownAdd, value: interceptAdd });
      Object.defineProperty(eventPrototype, 'removeEventListener', { ...ownRemove, value: interceptRemove });
      Object.defineProperty(owner, 'onmessage', { ...messageDescriptor, set: setMessage });
      `
          : ''
      }
      queueMicrotask(${module ? 'async ' : ''}() => {
        try {
          ${module ? 'await import(source);' : 'run(source);'}
          notify({ type: 'ready' });
          ${module ? 'flush();' : "for (const saved of queue) self.dispatchEvent(new MessageEvent('message', saved)); queue.length = 0;"}
        }${module ? " catch (error) { notify({ type: 'failed' }); nativeClose(); throw error; }" : ''} finally { dropUrl(source); }
      });
      return;
    }
    try {
      bytes += size(event.data, new Set(), 0);
      ports += event.ports.length;
    } catch { return halt(); }
    if (queue.length >= 128 || bytes > 8 * 1024 * 1024 || ports > 16) return halt();
    queue.push({ data: event.data, ports: event.ports, origin: event.origin, lastEventId: event.lastEventId });
  };
  self.addEventListener('message', receive);
})();`;
}
