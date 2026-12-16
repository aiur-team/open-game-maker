/** Options for the pinned local-worker Freeciv port, not Freeciv-web. */
export interface FreecivWorkerOptions {
  /** Create the build-controlled `server-worker.js` from the game frame. */
  createWorker(): Worker;
  /** Fresh, trusted files for each server start. The caller also owns client-side hydration. */
  files(): Readonly<Record<string, Uint8Array>>;
  maxFilesBytes: number;
  maxSaveBytes: number;
  onSave(bytes: Uint8Array): void;
  /** Invalid or oversized save bytes are recoverable; defaults to onError. */
  onSaveError?(error: Error): void;
  /** Worker/start failures are reported after detaching the failed worker, before notifying its old ports. */
  onError(error: Error): void;
  /** Deferred until exit has drained or timed out; stop, disposal or a newer start cancels it. */
  onExit?(code: number): void;
  /** Defaults to the frame's MessageChannel. */
  createChannel?(): MessageChannel;
}
/** Hooks to install on the client Module before loading the pinned port. One installed worker per client frame. */
export interface FreecivWorkerBridge {
  readonly hooks: {
    wgStartServer(args: string[]): boolean;
    wgStopServer(): void;
    wgServerExited(): boolean;
    wgPipe: { connect(port: number): MessagePort | null };
  };
  /** Requests a snapshot; a `snapshotted` reply does not mean that a save exists. */
  requestSnapshot(): boolean;
  /** Terminate the worker and release the client-side ports. Cannot be restarted. */
  dispose(): void;
}
function positiveLimit(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
const EXIT_DRAIN_MS = 1000;

function copyFiles(files: Readonly<Record<string, Uint8Array>>, limit: number) {
  const copies: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  const transfers: ArrayBuffer[] = [];
  let size = 0;
  for (const [path, bytes] of Object.entries(files)) {
    if (!path || path.includes('\0') || !(bytes instanceof Uint8Array)) throw new Error('Invalid Freeciv file');
    size += bytes.byteLength;
    if (!Number.isSafeInteger(size) || size > limit) throw new Error('Freeciv files exceed the configured limit');
    const copy = Uint8Array.from(bytes);
    copies[path] = copy;
    transfers.push(copy.buffer);
  }
  return { copies, transfers };
}

/**
 * Connect the page-side hooks to the port's single local server worker. This does not implement a game host or pause.
 */
export function createFreecivWorkerBridge(options: FreecivWorkerOptions): FreecivWorkerBridge {
  const { maxFilesBytes, maxSaveBytes } = options;
  if (!positiveLimit(maxFilesBytes) || !positiveLimit(maxSaveBytes)) {
    throw new Error('Invalid Freeciv byte limit');
  }

  let worker: Worker | undefined;
  let listeningPort: number | undefined;
  let disposed = false;
  let generation = 0;
  let starting = false;
  let retiring = 0;
  let used = false;
  const ports = new Set<MessagePort>();
  const closingPorts = new Set<MessagePort>();
  type Drain = {
    worker: Worker;
    ports: Set<MessagePort>;
    timer: ReturnType<typeof setTimeout>;
    code: number;
    generation: number;
    finishing: boolean;
  };
  const drains = new Set<Drain>();

  function notifyExit(code: number, exitGeneration: number): void {
    queueMicrotask(() => {
      if (!disposed && generation === exitGeneration) options.onExit?.(code);
    });
  }

  function queuePorts(oldPorts: Iterable<MessagePort>): void {
    for (const port of oldPorts) closingPorts.add(port);
  }

  function closePorts(): void {
    while (closingPorts.size) {
      const port = closingPorts.values().next().value!;
      closingPorts.delete(port);
      // wgpipe detects a disconnected peer through this sentinel; closing a port alone is silent.
      port.close();
      port.dispatchEvent(new MessageEvent('message', { data: null }));
    }
  }

  function finishDrain(drain: Drain, force: boolean): void {
    if (!drains.has(drain) || drain.finishing) return;
    drain.finishing = true;
    clearTimeout(drain.timer);
    const remaining = [...drain.ports];
    drain.ports.clear();
    // Keep starts blocked until the old client's socket callback, including WGPIPE.wake(), has unwound.
    retiring++;
    try {
      if (force) {
        queuePorts(remaining);
        closePorts();
      }
    } finally {
      queueMicrotask(() => {
        retiring--;
        if (!drains.delete(drain)) return;
        drain.worker.terminate();
        notifyExit(drain.code, drain.generation);
      });
    }
  }

  function gracefulExit(current: Worker, code: number, exitGeneration: number): void {
    worker = undefined;
    listeningPort = undefined;
    current.onmessage = null;
    current.onerror = null;
    current.onmessageerror = null;
    const oldPorts = new Set(ports);
    ports.clear();
    if (!oldPorts.size) {
      current.terminate();
      notifyExit(code, exitGeneration);
      return;
    }
    const drain: Drain = {
      worker: current,
      ports: oldPorts,
      code,
      generation: exitGeneration,
      finishing: false,
      timer: setTimeout(() => finishDrain(drain, true), EXIT_DRAIN_MS),
    };
    drains.add(drain);
  }

  function detach(): () => void {
    generation++;
    retiring++;
    const current = worker;
    worker = undefined;
    listeningPort = undefined;
    if (current) {
      current.onmessage = null;
      current.onerror = null;
      current.onmessageerror = null;
    }
    // Clear first: a port handler can wake the client and synchronously create a connection for a new worker.
    const oldPorts = [...ports];
    ports.clear();
    const oldDrains = [...drains];
    drains.clear();
    for (const drain of oldDrains) {
      clearTimeout(drain.timer);
      oldPorts.push(...drain.ports);
      drain.ports.clear();
    }
    queuePorts(oldPorts);
    current?.terminate();
    for (const drain of oldDrains) drain.worker.terminate();
    return () => {
      try {
        closePorts();
      } finally {
        retiring--;
      }
    };
  }

  function stop(): void {
    detach()();
  }

  function fail(message: string, cause?: unknown): void {
    const closeOldPorts = detach();
    try {
      options.onError(new Error(message, cause === undefined ? undefined : { cause }));
    } finally {
      closeOldPorts();
    }
  }

  const hooks: FreecivWorkerBridge['hooks'] = {
    wgStartServer(args) {
      if (disposed || used || worker || starting || retiring || drains.size) return false;
      starting = true;
      const attemptGeneration = generation;
      let current: Worker | undefined;
      let installed = false;
      try {
        if (!Array.isArray(args)) throw new Error('Invalid Freeciv server arguments');
        const startArgs = [...args];
        if (startArgs.some((arg) => typeof arg !== 'string')) {
          throw new Error('Invalid Freeciv server arguments');
        }
        if (disposed || generation !== attemptGeneration) return false;
        const { copies, transfers } = copyFiles(options.files(), maxFilesBytes);
        if (disposed || generation !== attemptGeneration) return false;
        current = options.createWorker();
        if (disposed || generation !== attemptGeneration) {
          current.terminate();
          return false;
        }
        const activeWorker = current;
        const serverGeneration = ++generation;
        worker = activeWorker;
        installed = true;
        used = true;
        activeWorker.onmessage = (event: MessageEvent<unknown>) => {
          if (worker !== activeWorker || !event.data || typeof event.data !== 'object') return;
          const message = event.data as { type?: unknown; port?: unknown; bytes?: unknown; code?: unknown };
          if (message.type === 'listening') {
            if (
              typeof message.port === 'number' &&
              Number.isInteger(message.port) &&
              message.port >= 0 &&
              message.port <= 65535
            ) {
              listeningPort = message.port;
            }
          } else if (message.type === 'saved') {
            if (
              !(message.bytes instanceof Uint8Array) ||
              !message.bytes.byteLength ||
              message.bytes.byteLength > maxSaveBytes
            ) {
              (options.onSaveError ?? options.onError).call(options, new Error('Invalid or oversized Freeciv save'));
              return;
            }
            options.onSave(Uint8Array.from(message.bytes));
          } else if (message.type === 'exit') {
            const code = typeof message.code === 'number' && Number.isSafeInteger(message.code) ? message.code : -1;
            gracefulExit(activeWorker, code, serverGeneration);
          }
        };
        activeWorker.onerror = (event) => {
          if (worker !== activeWorker) return;
          event.preventDefault();
          fail(
            'Freeciv server worker failed',
            event.error ?? {
              message: event.message,
              filename: event.filename,
              line: event.lineno,
              column: event.colno,
            },
          );
        };
        activeWorker.onmessageerror = () => {
          if (worker === activeWorker) fail('Freeciv server worker message failed');
        };
        activeWorker.postMessage({ type: 'start', args: startArgs, files: copies }, transfers);
        return worker === activeWorker && generation === serverGeneration && !disposed;
      } catch (error) {
        if ((installed && worker !== current) || (!installed && (disposed || generation !== attemptGeneration))) {
          return false;
        }
        const closeOldPorts = detach();
        try {
          options.onError(error instanceof Error ? error : new Error('Freeciv server could not start'));
        } finally {
          closeOldPorts();
        }
        return false;
      } finally {
        starting = false;
      }
    },
    wgStopServer: stop,
    wgServerExited: () => !worker,
    wgPipe: {
      connect(port) {
        const current = worker;
        if (!current || listeningPort !== port) return null;
        const connectionGeneration = generation;
        let channel: MessageChannel | undefined;
        try {
          channel = options.createChannel?.() ?? new MessageChannel();
          if (disposed || worker !== current || generation !== connectionGeneration || listeningPort !== port) {
            channel.port1.close();
            channel.port2.close();
            return null;
          }
          current.postMessage({ type: 'connect', port: channel.port2 }, [channel.port2]);
          if (disposed || worker !== current || generation !== connectionGeneration) {
            channel.port1.close();
            channel.port2.close();
            return null;
          }
          const clientPort = channel.port1;
          const close = clientPort.close.bind(clientPort);
          clientPort.close = () => {
            ports.delete(clientPort);
            const finished: Drain[] = [];
            for (const drain of drains) {
              if (drain.ports.delete(clientPort) && !drain.ports.size) finished.push(drain);
            }
            close();
            for (const drain of finished) finishDrain(drain, false);
          };
          ports.add(clientPort);
          return clientPort;
        } catch {
          channel?.port1.close();
          channel?.port2.close();
          if (worker === current && generation === connectionGeneration) fail('Freeciv server connection failed');
          return null;
        }
      },
    },
  };

  return {
    hooks,
    requestSnapshot() {
      if (!worker) return false;
      try {
        worker.postMessage({ type: 'snapshot' });
        return true;
      } catch {
        fail('Freeciv snapshot request failed');
        return false;
      }
    },
    dispose() {
      disposed = true;
      stop();
    },
  };
}
