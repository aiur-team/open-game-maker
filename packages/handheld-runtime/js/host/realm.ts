import { utf8Decode, utf8Encode } from '@gm/device-sync/device';
import { guardSurface, unavailable } from '../../../sdk/src/mini/subset.js';

type Listener = ((event: MiniEvent) => void) | { handleEvent(event: MiniEvent): void };
type Task = (callback: () => void) => void;

class MiniEvent {
  defaultPrevented = false;
  readonly cancelable: boolean;

  constructor(
    readonly type: string,
    options?: { cancelable?: boolean },
  ) {
    this.cancelable = options?.cancelable ?? false;
  }

  preventDefault(): void {
    if (this.cancelable) this.defaultPrevented = true;
  }
}

class MiniCustomEvent extends MiniEvent {
  readonly detail: unknown;

  constructor(type: string, options?: { cancelable?: boolean; detail?: unknown }) {
    super(type, options);
    this.detail = options?.detail ?? null;
  }
}

class MiniEventTarget {
  readonly #listeners = new Map<string, Map<Listener, boolean>>();

  addEventListener(type: string, listener: Listener | null, options?: boolean | { once?: boolean }): void {
    if (!listener) return;
    const listeners = this.#listeners.get(type) ?? new Map<Listener, boolean>();
    if (!listeners.has(listener)) listeners.set(listener, typeof options === 'object' && Boolean(options.once));
    this.#listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener | null): void {
    if (listener) this.#listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: MiniEvent): boolean {
    const listeners = this.#listeners.get(event.type);
    if (listeners) {
      for (const [listener, once] of [...listeners]) {
        if (!listeners.has(listener)) continue;
        if (once) listeners.delete(listener);
        if (typeof listener === 'function') listener.call(this, event);
        else listener.handleEvent(event);
      }
    }
    return !event.defaultPrevented;
  }

  clear(): void {
    this.#listeners.clear();
  }
}

class MiniPort {
  #peer?: MiniPort;
  #queue: unknown[] = [];
  #onmessage: ((event: { data: unknown }) => void) | null = null;
  #started = false;
  #scheduled = false;
  #closed = false;
  readonly #queueTask: Task;

  static pair(task: Task): { port1: MiniPort; port2: MiniPort } {
    const port1 = new MiniPort(task);
    const port2 = new MiniPort(task);
    port1.#peer = port2;
    port2.#peer = port1;
    return { port1, port2 };
  }

  private constructor(task: Task) {
    this.#queueTask = task;
  }

  set onmessage(listener: ((event: { data: unknown }) => void) | null) {
    this.#onmessage = listener;
    if (listener) this.start();
  }

  get onmessage(): ((event: { data: unknown }) => void) | null {
    return this.#onmessage;
  }

  start(): void {
    this.#started = true;
    this.#schedule();
  }

  close(): void {
    this.#closed = true;
    this.#queue = [];
    this.#onmessage = null;
    this.#peer = undefined;
  }

  postMessage(data: unknown): void {
    const peer = this.#peer;
    if (this.#closed || !peer || peer.#closed) return;
    peer.#queue.push(data);
    peer.#schedule();
  }

  #schedule(): void {
    if (!this.#started || this.#closed || this.#scheduled || !this.#queue.length) return;
    this.#scheduled = true;
    this.#queueTask(() => {
      this.#scheduled = false;
      if (this.#closed) return;
      const pending = this.#queue.splice(0);
      for (const data of pending) {
        if (this.#closed) break;
        this.#onmessage?.({ data });
      }
      this.#schedule();
    });
  }
}

class MiniSearchParams {
  readonly #values = new Map<string, string>();

  constructor(search = '') {
    for (const entry of search.replace(/^\?/, '').split('&')) {
      if (!entry) continue;
      const index = entry.indexOf('=');
      const key = this.#decode(index < 0 ? entry : entry.slice(0, index));
      if (!this.#values.has(key)) this.#values.set(key, this.#decode(index < 0 ? '' : entry.slice(index + 1)));
    }
  }

  get(key: string): string | null {
    return this.#values.get(key) ?? null;
  }

  #decode(value: string): string {
    const spaces = value.replace(/\+/g, ' ');
    try {
      return decodeURIComponent(spaces);
    } catch {
      return spaces;
    }
  }
}

class MiniUrl {
  readonly origin: string;
  readonly href: string;
  readonly search: string;

  constructor(href: string) {
    const match = /^(https?):\/\/([^/?#\s@\\]+)([^?#]*)(\?[^#]*)?(?:#.*)?$/i.exec(href);
    if (!match) throw new TypeError('Invalid URL');
    const protocol = match[1]!.toLowerCase();
    const host = match[2]!.toLowerCase().replace(protocol === 'https' ? /:443$/ : /:80$/, '');
    this.origin = `${protocol}://${host}`;
    this.href = href;
    this.search = match[4] ?? '';
  }
}

class MiniTextEncoder {
  readonly encoding = 'utf-8';

  encode(text = ''): Uint8Array {
    return utf8Encode(String(text));
  }
}

class MiniTextDecoder {
  readonly encoding = 'utf-8';

  decode(input?: ArrayBuffer | ArrayBufferView): string {
    if (!input) return '';
    const bytes = ArrayBuffer.isView(input)
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input);
    return utf8Decode(bytes).replace(/^\uFEFF/, '');
  }
}

type Timer = { callback: (...args: unknown[]) => void; args: unknown[]; due: number; interval?: number };

function gameTasks(onFault: (error: unknown) => void) {
  const timers = new Map<number, Timer>();
  const frames = new Map<number, (at: number) => void>();
  let offset = 0;
  let previous: number | undefined;
  let serial = 0;
  let paused = false;

  const schedule = (callback: Timer['callback'], delay: number | undefined, args: unknown[], repeat: boolean) => {
    if (typeof callback !== 'function') throw new TypeError('timer callback must be a function');
    const span = Math.max(repeat ? 1 : 0, Math.min(Number(delay) || 0, 2_147_483_647));
    const id = ++serial;
    timers.set(id, { callback, args, due: offset + span, ...(repeat ? { interval: span } : {}) });
    return id;
  };

  return {
    setTimeout: (callback: Timer['callback'], delay?: number, ...args: unknown[]) =>
      schedule(callback, delay, args, false),
    setInterval: (callback: Timer['callback'], delay?: number, ...args: unknown[]) =>
      schedule(callback, delay, args, true),
    clearTimeout: (id: number) => timers.delete(id),
    requestAnimationFrame(callback: (at: number) => void) {
      if (typeof callback !== 'function') throw new TypeError('frame callback must be a function');
      const id = ++serial;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    setPaused: (value: boolean) => {
      paused = value;
    },
    clear() {
      timers.clear();
      frames.clear();
    },
    turn(at: number) {
      if (!paused && previous !== undefined) offset += Math.max(0, at - previous);
      previous = at;
      if (paused) return;
      try {
        const work = [...timers].filter(([, timer]) => timer.due <= offset).sort(([, a], [, b]) => a.due - b.due);
        for (const [id, timer] of work) {
          if (paused) return;
          if (!timers.has(id)) continue;
          if (timer.interval === undefined) timers.delete(id);
          else timer.due = offset + timer.interval;
          timer.callback(...timer.args);
        }
        for (const [id, callback] of [...frames]) {
          if (paused) return;
          if (frames.delete(id)) callback(at);
        }
      } catch (error) {
        onFault(error);
      }
    },
  };
}

function cloneJson(value: unknown): unknown {
  if (value === undefined) return value;
  try {
    return JSON.parse(
      JSON.stringify(value, (_key, item: unknown) => {
        if (typeof item === 'function' || typeof item === 'symbol') throw new TypeError('Unsupported clone value');
        return item;
      }),
    ) as unknown;
  } catch {
    const error = new Error('Value cannot be cloned in the Mini JSON fallback');
    error.name = 'DataCloneError';
    throw error;
  }
}

const referrer = 'https://player.ogm.invalid/';
const gameOrigin = 'https://game.ogm.invalid';

export function installRealm({
  post,
  onFault,
  search = '',
}: {
  post: (data: unknown, origin: string) => void;
  onFault: (error: unknown) => void;
  search?: string;
}) {
  const timers = gameTasks(onFault);
  const windowEvents = new MiniEventTarget();
  const documentEvents = new MiniEventTarget();
  const parent = Object.freeze({ postMessage: post });
  let hidden = false;
  const document = guardSurface(
    {
      referrer,
      get hidden() {
        return hidden;
      },
      get visibilityState() {
        return hidden ? 'hidden' : 'visible';
      },
      pointerLockElement: null,
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
      dispatchEvent: documentEvents.dispatchEvent.bind(documentEvents),
      createElement() {
        throw unavailable('document.createElement');
      },
    },
    'document',
  );
  const queueTask: Task = globalThis.setTimeout.bind(globalThis);
  const root = globalThis as Record<string, unknown>;
  Object.assign(root, {
    window: root,
    self: root,
    parent,
    document,
    addEventListener: windowEvents.addEventListener.bind(windowEvents),
    removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    dispatchEvent: windowEvents.dispatchEvent.bind(windowEvents),
    Event: MiniEvent,
    CustomEvent: MiniCustomEvent,
    EventTarget: MiniEventTarget,
    MessageChannel: class {
      readonly port1: MiniPort;
      readonly port2: MiniPort;
      constructor() {
        const { port1, port2 } = MiniPort.pair(queueTask);
        this.port1 = port1;
        this.port2 = port2;
      }
    },
    location: Object.freeze({ origin: gameOrigin, search, href: `${gameOrigin}/index.html${search}` }),
    URL: root.URL ?? MiniUrl,
    URLSearchParams: root.URLSearchParams ?? MiniSearchParams,
    TextEncoder: root.TextEncoder ?? MiniTextEncoder,
    TextDecoder: root.TextDecoder ?? MiniTextDecoder,
    structuredClone: root.structuredClone ?? cloneJson,
    setTimeout: timers.setTimeout,
    setInterval: timers.setInterval,
    clearTimeout: timers.clearTimeout,
    clearInterval: timers.clearTimeout,
    requestAnimationFrame: timers.requestAnimationFrame,
    cancelAnimationFrame: timers.cancelAnimationFrame,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    navigator: Object.freeze({ userAgent: 'OGM Player (miyoo-mini)', getGamepads: () => [] }),
  });

  return {
    channel: () => MiniPort.pair(queueTask),
    hello: (data: string, origin: string, port: MiniPort) =>
      queueTask(() => {
        const event = Object.assign(new MiniEvent('message'), { data, origin, source: parent, ports: [port] });
        windowEvents.dispatchEvent(event);
      }),
    setHidden(value: boolean) {
      if (hidden === value) return;
      hidden = value;
      documentEvents.dispatchEvent(new MiniEvent('visibilitychange'));
    },
    tasks: timers,
    clear() {
      timers.clear();
      windowEvents.clear();
      documentEvents.clear();
    },
  };
}

export type MiniRealm = ReturnType<typeof installRealm>;
