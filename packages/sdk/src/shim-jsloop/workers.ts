const MAX_WORKERS = 16;
const MAX_QUEUED_RESULTS = 64;

export interface JsLoopWorkerDriver {
  open(source: string, options?: WorkerOptions): Worker;
  revoke(source: string): void;
  defer(callback: () => void): void;
  report(error: Error): void;
}

/** Let declared workers finish bounded work while the host holds the game. Deliver their results only in play. */
export function createJsLoopWorkerScope(sources: Readonly<Record<string, string>>, driver: JsLoopWorkerDriver) {
  const workers = new Set<Worker>();
  const urls = new Map<string, string>();
  const replay = new WeakSet<Event>();
  const held: Array<{ worker: Worker; event: Event }> = [];
  let paused = true;
  let disposed = false;
  let scheduled = false;

  function closePorts(event: Event) {
    if (event instanceof MessageEvent) {
      for (const port of event.ports) port.close();
    }
  }

  function flush() {
    scheduled = false;
    while (!disposed && !paused && held.length) {
      const result = held.shift()!;
      if (!workers.has(result.worker)) continue;
      replay.add(result.event);
      result.worker.dispatchEvent(result.event);
    }
  }

  function release() {
    if (!scheduled && !paused && held.length) {
      scheduled = true;
      driver.defer(flush);
    }
  }

  return {
    create(id: string): Worker {
      if (disposed) throw new Error('JS-loop worker scope is disposed');
      if (!Object.hasOwn(sources, id)) throw new Error(`JS-loop worker is undeclared: ${id}`);
      if (workers.size >= MAX_WORKERS) throw new RangeError('JS-loop worker budget exceeded');
      const source = urls.get(id) ?? URL.createObjectURL(new Blob([sources[id]!], { type: 'text/javascript' }));
      urls.set(id, source);
      // Stage bundles the module graph into one script. Classic blob workers work in the opaque game frame.
      const worker = driver.open(source, { type: 'classic' });
      workers.add(worker);
      const nativeTerminate = worker.terminate.bind(worker);
      const capture = (event: Event) => {
        if (replay.has(event) || (!paused && !held.length)) return;
        event.stopImmediatePropagation();
        if (held.length >= MAX_QUEUED_RESULTS) {
          closePorts(event);
          terminate();
          driver.report(new RangeError('JS-loop worker result budget exceeded'));
          return;
        }
        const copy =
          event instanceof MessageEvent
            ? new MessageEvent(event.type, { data: event.data, ports: [...event.ports] })
            : new ErrorEvent(event.type, {
                error: (event as ErrorEvent).error,
                message: (event as ErrorEvent).message,
              });
        held.push({ worker, event: copy });
        release();
      };
      const events = ['message', 'messageerror', 'error'] as const;
      function terminate() {
        if (!workers.delete(worker)) return;
        for (const type of events) worker.removeEventListener(type, capture, true);
        for (let index = held.length - 1; index >= 0; index--) {
          const result = held[index]!;
          if (result.worker === worker) {
            closePorts(result.event);
            held.splice(index, 1);
          }
        }
        nativeTerminate();
      }
      for (const type of events) worker.addEventListener(type, capture, true);
      worker.terminate = terminate;
      return worker;
    },
    setPaused(value: boolean) {
      paused = value;
      release();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const worker of workers) worker.terminate();
      for (const url of urls.values()) driver.revoke(url);
      urls.clear();
    },
  };
}
