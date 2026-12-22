/** Experimental async, read-only XHR adapter over a frame's authenticated fetch. */
import type { ReportBytes } from './asset-opening.js';
const MAX_RESPONSE_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES = 768 * 1024 * 1024;
const MAX_QUEUE = 256;
const MAX_QUEUE_WAIT_MS = 30_000;
const MAX_ACTIVE_QUEUE_WAIT_MS = 300_000;
const MAX_DOCUMENT_BYTES = 1024 * 1024;
const MAX_JSON_BYTES = 8 * 1024 * 1024;

function decode(bytes: ArrayBuffer, mime: string): string {
  const charset = /(?:^|;)\s*charset\s*=\s*(?:"([^"]+)"|([^;\s]+))/iu.exec(mime);
  try {
    return new TextDecoder(charset?.[1] ?? charset?.[2] ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function parseDocument(text: string, mime: string): Document | null {
  const type = mime.split(';', 1)[0]!.trim().toLowerCase();
  const html = type === 'text/html';
  if (!html && !/^(?:text\/xml|application\/xml|[a-z0-9.+-]+\/[a-z0-9.+-]+\+xml)$/u.test(type)) return null;
  const document = new DOMParser().parseFromString(text, html ? 'text/html' : 'application/xml');
  return !html && document.querySelector('parsererror') ? null : document;
}

async function boundedBody(response: Response, signal: AbortSignal, maximumBytes: number): Promise<ArrayBuffer> {
  if (!response.body) return new ArrayBuffer(0);
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > maximumBytes) throw new Error('Response too large');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error('Request aborted');
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) throw new Error('Response too large');
      chunks.push(value.slice());
    }
    const output = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output.buffer;
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export function installAssetXhr(
  rootUrl: string,
  assetFetch: typeof fetch,
  limits: { maxResponseBytes?: number; maxTotalBytes?: number } = {},
  progressCallbacks?: WeakMap<AbortSignal, ReportBytes>,
): { dispose(): void } {
  const root = new URL(rootUrl);
  if (
    !['http:', 'https:'].includes(root.protocol) ||
    !root.pathname.endsWith('/') ||
    root.search ||
    root.hash ||
    root.username ||
    root.password
  )
    throw new TypeError('invalid asset root');
  const maxResponseBytes = limits.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const maxTotalBytes = limits.maxTotalBytes ?? MAX_TOTAL_BYTES;
  if (
    !Number.isSafeInteger(maxResponseBytes) ||
    maxResponseBytes < 1 ||
    maxResponseBytes > MAX_RESPONSE_BYTES ||
    !Number.isSafeInteger(maxTotalBytes) ||
    maxTotalBytes > MAX_TOTAL_BYTES ||
    maxTotalBytes < 4 * maxResponseBytes
  )
    throw new TypeError('invalid XHR byte limit');
  const previous = globalThis.XMLHttpRequest;
  const runFetch = assetFetch.bind(globalThis);
  const Abort = AbortController;
  const NativeEvent = Event;
  const NativeProgress = ProgressEvent;
  const NativeBlob = Blob;
  const report = globalThis.reportError?.bind(globalThis) ?? ((error: unknown) => console.error(error));
  const pending = new Set<AssetXhr>();
  let disposed = false;
  type Hold = { bytes: number };
  type Waiter = {
    signal: AbortSignal;
    resolve: (release: () => void) => void;
    reject: (error: Error) => void;
    abort: () => void;
    progress: () => void;
    timer: ReturnType<typeof setTimeout>;
  };
  const holds = new Set<Hold>();
  const waiters: Waiter[] = [];
  const reservationBytes = 4 * maxResponseBytes;
  let usedBytes = 0;
  let activeCount = 0;
  const noteProgress = () => {
    for (const waiter of waiters) waiter.progress();
  };
  const reserve = (): (() => void) => {
    usedBytes += reservationBytes;
    activeCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      usedBytes -= reservationBytes;
      activeCount -= 1;
      noteProgress();
      pump();
    };
  };
  const pump = () => {
    while (!disposed && waiters.length && activeCount < 4 && usedBytes + reservationBytes <= maxTotalBytes) {
      const waiter = waiters.shift()!;
      waiter.signal.removeEventListener('abort', waiter.abort);
      clearTimeout(waiter.timer);
      waiter.resolve(reserve());
    }
  };
  const releaseHold = (hold: Hold) => {
    if (!holds.delete(hold)) return;
    finalizer?.unregister(hold);
    usedBytes -= hold.bytes;
    pump();
  };
  const finalizer =
    typeof FinalizationRegistry === 'undefined' ? undefined : new FinalizationRegistry<Hold>(releaseHold);
  const retain = (target: object, bytes: number): Hold | undefined => {
    if (!bytes) return undefined;
    const hold = { bytes };
    holds.add(hold);
    usedBytes += bytes;
    finalizer?.register(target, hold, hold);
    return hold;
  };
  const acquire = (signal: AbortSignal): (() => void) | Promise<() => void> => {
    if (disposed || signal.aborted || waiters.length >= MAX_QUEUE)
      return Promise.reject(new Error('XHR queue unavailable'));
    if (!waiters.length && activeCount < 4 && usedBytes + reservationBytes <= maxTotalBytes) return reserve();
    return new Promise((resolve, reject) => {
      let deadline = Date.now() + MAX_ACTIVE_QUEUE_WAIT_MS;
      const expire = () => {
        if (activeCount > 0 && Date.now() < deadline) {
          waiter.timer = setTimeout(expire, Math.min(MAX_QUEUE_WAIT_MS, deadline - Date.now()));
          return;
        }
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        signal.removeEventListener('abort', waiter.abort);
        reject(new Error('XHR admission timed out'));
        pump();
      };
      const waiter: Waiter = {
        signal,
        resolve,
        reject,
        progress: () => {
          deadline = Date.now() + MAX_ACTIVE_QUEUE_WAIT_MS;
        },
        abort: () => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          clearTimeout(waiter.timer);
          reject(new Error('Request aborted'));
          pump();
        },
        timer: setTimeout(expire, MAX_QUEUE_WAIT_MS),
      };
      signal.addEventListener('abort', waiter.abort, { once: true });
      waiters.push(waiter);
      pump();
    });
  };
  class AssetXhr extends EventTarget {
    static readonly UNSENT = 0;
    static readonly OPENED = 1;
    static readonly HEADERS_RECEIVED = 2;
    static readonly LOADING = 3;
    static readonly DONE = 4;
    readonly UNSENT = 0;
    readonly OPENED = 1;
    readonly HEADERS_RECEIVED = 2;
    readonly LOADING = 3;
    readonly DONE = 4;
    readyState = 0;
    status = 0;
    statusText = '';
    responseURL = '';
    timeout = 0;
    private kind: XMLHttpRequestResponseType = '';
    private result: unknown = null;
    private text = '';
    private xml: Document | null = null;
    private mimeOverride = '';
    private headers = new Headers();
    private outgoing = new Headers();
    private method = '';
    private url = '';
    private active = false;
    private controller: AbortController | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private sequence = 0;
    private textHold: Hold | undefined;
    get responseType(): XMLHttpRequestResponseType {
      return this.kind;
    }
    set responseType(value: XMLHttpRequestResponseType) {
      if (!['', 'text', 'arraybuffer', 'blob', 'json', 'document'].includes(value))
        throw new DOMException('Unsupported response type', 'NotSupportedError');
      if (this.active || this.readyState >= this.LOADING)
        throw new DOMException('Request in progress', 'InvalidStateError');
      this.kind = value;
    }
    get withCredentials(): boolean {
      return false;
    }
    set withCredentials(value: boolean) {
      if (value) throw new DOMException('Credentials unsupported', 'NotSupportedError');
    }
    get response(): unknown {
      return this.result;
    }
    get responseText(): string {
      if (this.kind !== '' && this.kind !== 'text') throw new DOMException('Response is not text', 'InvalidStateError');
      return this.text;
    }
    get responseXML(): Document | null {
      if (this.kind !== '' && this.kind !== 'document')
        throw new DOMException('Response is not a document', 'InvalidStateError');
      return this.xml;
    }
    private fire(type: string, bytes = 0, size = 0) {
      const total = Number.isFinite(size) && size >= bytes ? size : 0;
      const event =
        type === 'readystatechange'
          ? new NativeEvent(type)
          : new NativeProgress(type, { loaded: bytes, total, lengthComputable: total > 0 });
      this.dispatchEvent(event);
    }
    private state(value: number) {
      this.readyState = value;
      this.fire('readystatechange');
    }
    private reset() {
      if (this.textHold) releaseHold(this.textHold);
      this.textHold = undefined;
      this.status = 0;
      this.statusText = '';
      this.responseURL = '';
      this.result = null;
      this.text = '';
      this.xml = null;
      this.headers = new Headers();
    }
    private finish(type: 'abort' | 'error' | 'timeout') {
      if (!this.active) return;
      this.active = false;
      const sequence = ++this.sequence;
      this.controller?.abort();
      clearTimeout(this.timer);
      pending.delete(this);
      this.reset();
      this.state(this.DONE);
      if (sequence !== this.sequence) return;
      this.fire(type);
      if (sequence !== this.sequence) return;
      this.fire('loadend');
    }
    open(method: string, url: string | URL, async = true, username?: string | null, password?: string | null): void {
      if (disposed) throw new DOMException('Adapter closed', 'InvalidStateError');
      const normalized = `${method}`.toUpperCase();
      if (
        !['GET', 'HEAD'].includes(normalized) ||
        !async ||
        (username != null && username !== '') ||
        (password != null && password !== '')
      )
        throw new DOMException('Only asynchronous GET and HEAD are supported', 'NotSupportedError');
      const target = new URL(`${url}`, root);
      if (!['http:', 'https:', 'blob:', 'data:'].includes(target.protocol))
        throw new DOMException('Unsupported URL', 'NotSupportedError');
      if ((target.protocol === 'http:' || target.protocol === 'https:') && target.origin !== root.origin)
        throw new DOMException('Cross-origin URL unsupported', 'NotSupportedError');
      if (this.active) this.finish('abort');
      this.sequence++;
      this.reset();
      this.outgoing = new Headers();
      this.method = normalized;
      this.url = target.href;
      this.state(this.OPENED);
    }
    setRequestHeader(name: string, value: string): void {
      if (this.readyState !== this.OPENED || this.active)
        throw new DOMException('Request not open', 'InvalidStateError');
      if (`${name}`.toLowerCase() !== 'range')
        throw new DOMException('Unsupported request header', 'NotSupportedError');
      this.outgoing.append(name, value);
    }
    getResponseHeader(name: string): string | null {
      return this.readyState < this.HEADERS_RECEIVED ? null : this.headers.get(name);
    }
    getAllResponseHeaders(): string {
      if (this.readyState < this.HEADERS_RECEIVED) return '';
      return [...this.headers].map(([name, value]) => `${name}: ${value}\r\n`).join('');
    }
    overrideMimeType(value: string): void {
      if (this.readyState >= this.LOADING) throw new DOMException('Request in progress', 'InvalidStateError');
      this.mimeOverride = new Headers({ 'content-type': `${value}` }).get('content-type') ?? '';
    }
    send(body?: Document | XMLHttpRequestBodyInit | null): void {
      if (disposed || this.readyState !== this.OPENED || this.active)
        throw new DOMException('Request not open', 'InvalidStateError');
      if (body != null) throw new DOMException('Request bodies unsupported', 'NotSupportedError');
      if (!Number.isFinite(this.timeout) || this.timeout < 0) throw new TypeError('invalid timeout');
      this.active = true;
      pending.add(this);
      const sequence = ++this.sequence;
      const controller = new Abort();
      this.controller = controller;
      this.fire('loadstart');
      if (!this.active || sequence !== this.sequence) return;
      if (this.timeout) this.timer = setTimeout(() => this.finish('timeout'), this.timeout);
      void (async () => {
        let release: (() => void) | undefined;
        try {
          const admission = acquire(controller.signal);
          release = typeof admission === 'function' ? admission : await admission;
          if (!this.active || sequence !== this.sequence) return;
          progressCallbacks?.set(controller.signal, (received, size) => {
            noteProgress();
            if (received && this.active && sequence === this.sequence) this.fire('progress', received, size);
          });
          const response = await runFetch(this.url, {
            method: this.method,
            headers: this.outgoing,
            signal: controller.signal,
          });
          if (!this.active || sequence !== this.sequence) return;
          this.status = response.status;
          this.statusText = response.statusText;
          this.responseURL = response.url || this.url;
          this.headers = new Headers(response.headers);
          this.state(this.HEADERS_RECEIVED);
          if (!this.active || sequence !== this.sequence) return;
          const buffer = await boundedBody(response, controller.signal, maxResponseBytes);
          if (!this.active || sequence !== this.sequence) return;
          const mime = this.mimeOverride || this.headers.get('content-type') || 'application/octet-stream';
          if (this.kind === '' || this.kind === 'text') {
            this.text = decode(buffer, mime);
            this.result = this.text;
          }
          this.state(this.LOADING);
          if (!this.active || sequence !== this.sequence) return;
          this.fire('progress', buffer.byteLength, Number(this.headers.get('content-length')));
          if (!this.active || sequence !== this.sequence) return;
          if (this.kind === 'arraybuffer') this.result = buffer;
          else if (this.kind === 'blob') this.result = new NativeBlob([buffer], { type: mime.split(';', 1)[0] });
          else if (this.kind === 'document') {
            if (buffer.byteLength > Math.min(MAX_DOCUMENT_BYTES, Math.floor(reservationBytes / 16)))
              throw new Error('Document too large');
            this.xml = parseDocument(decode(buffer, mime), mime);
            this.result = this.xml;
          } else if (this.kind === 'json') {
            if (buffer.byteLength > Math.min(MAX_JSON_BYTES, Math.floor(reservationBytes / 16)))
              throw new Error('JSON response too large');
            this.text = new TextDecoder().decode(buffer);
            try {
              this.result = JSON.parse(this.text) as unknown;
            } catch {
              this.result = null;
            }
            this.text = '';
          }
          if (this.kind === '' && buffer.byteLength <= Math.min(MAX_DOCUMENT_BYTES, Math.floor(reservationBytes / 18)))
            this.xml = parseDocument(this.text, mime);
          const objectResult = this.result !== null && typeof this.result === 'object';
          const retainedBytes =
            this.kind === 'document'
              ? 16 * buffer.byteLength
              : this.kind === 'json'
                ? 16 * buffer.byteLength
                : this.kind === '' || this.kind === 'text'
                  ? 2 * this.text.length
                  : buffer.byteLength;
          const hold = retain(objectResult ? (this.result as object) : this, retainedBytes);
          if (!objectResult) this.textHold = hold;
          if (this.kind === '' && this.xml) retain(this.xml, 16 * buffer.byteLength);
          this.active = false;
          clearTimeout(this.timer);
          pending.delete(this);
          this.state(this.DONE);
          if (sequence !== this.sequence) return;
          this.fire('load');
          if (sequence !== this.sequence) return;
          this.fire('loadend');
        } catch {
          if (this.active && sequence === this.sequence) this.finish('error');
        } finally {
          progressCallbacks?.delete(controller.signal);
          release?.();
        }
      })();
    }
    abort(): void {
      this.finish('abort');
    }
  }
  const { addEventListener, removeEventListener } = EventTarget.prototype;
  for (const type of ['readystatechange', 'loadstart', 'progress', 'abort', 'error', 'load', 'timeout', 'loadend']) {
    const handlers = new WeakMap<AssetXhr, { callback: EventListener; listener: EventListener }>();
    Object.defineProperty(AssetXhr.prototype, `on${type}`, {
      configurable: true,
      enumerable: true,
      get(this: AssetXhr) {
        return handlers.get(this)?.callback ?? null;
      },
      set(this: AssetXhr, callback: EventListener | null) {
        const current = handlers.get(this);
        if (typeof callback !== 'function') {
          if (current) {
            removeEventListener.call(this, type, current.listener);
            handlers.delete(this);
          }
          return;
        }
        if (current) {
          current.callback = callback;
          return;
        }
        const handler = {
          callback,
          listener: (event: Event) => {
            try {
              handler.callback.call(this, event);
            } catch (error) {
              report(error);
            }
          },
        };
        addEventListener.call(this, type, handler.listener);
        handlers.set(this, handler);
      },
    });
  }
  Object.defineProperty(globalThis, 'XMLHttpRequest', { configurable: true, writable: true, value: AssetXhr });
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const xhr of pending) xhr.abort();
      for (const hold of holds) releaseHold(hold);
      if (globalThis.XMLHttpRequest === (AssetXhr as unknown as typeof XMLHttpRequest))
        Object.defineProperty(globalThis, 'XMLHttpRequest', { configurable: true, writable: true, value: previous });
    },
  };
}
