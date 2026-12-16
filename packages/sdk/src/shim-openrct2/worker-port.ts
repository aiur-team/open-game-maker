import type { ActionFrame, PlayerSettings } from '@ogm/contracts';
import type { OpenRCT2V1Port } from './adapter.js';

function stopWorker(worker: Worker, graceful: boolean) {
  if (!graceful) {
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    return;
  }
  let stopped = false;
  const finish = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  };
  const timer = setTimeout(finish, 1_000);
  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (event.data && typeof event.data === 'object' && (event.data as { type?: unknown }).type === 'disposed')
      finish();
  };
  worker.onerror = (event) => {
    event.preventDefault();
    finish();
  };
  worker.onmessageerror = finish;
  try {
    worker.postMessage({ type: 'dispose' });
  } catch {
    finish();
  }
}

function listenWorker(
  worker: Worker,
  handlers: {
    disposed(): boolean;
    started(): void;
    firstFrame(): void;
    failed(code?: unknown, stopped?: boolean): void;
  },
) {
  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (handlers.disposed() || !event.data || typeof event.data !== 'object') return;
    const message = event.data as { type?: unknown; code?: unknown };
    if (message.type === 'started') handlers.started();
    else if (message.type === 'first-frame') handlers.firstFrame();
    else if (message.type === 'error') handlers.failed(message.code, true);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    handlers.failed();
  };
  worker.onmessageerror = () => handlers.failed();
}

/** The worker script and its engine bytes must already be reviewed by the game. */
export function createOpenRCT2WorkerPort(options: { createWorker(): Worker; canvas: OffscreenCanvas }): OpenRCT2V1Port {
  let worker: Worker | undefined;
  let used = false;
  let disposed = false;
  let settled = false;
  let sawFrame = false;
  let request: Parameters<OpenRCT2V1Port['start']>[0] | undefined;
  let resolveStart = () => {};
  let rejectStart: (error: unknown) => void = () => {};
  const abort = () => close(request?.signal.reason ?? new DOMException('OpenRCT2 worker disposed', 'AbortError'));
  function close(reason: unknown, graceful = true) {
    if (disposed) return;
    disposed = true;
    request?.signal.removeEventListener('abort', abort);
    const current = worker;
    worker = undefined;
    if (!settled) {
      settled = true;
      rejectStart(reason);
    }
    if (current) stopWorker(current, graceful);
  }
  function fail(code?: unknown, stopped = false) {
    if (disposed) return;
    const error = new Error(
      code === 'runtime-out-of-memory' ? 'OpenRCT2 worker: out of memory' : 'OpenRCT2 worker failed',
    );
    close(error, !stopped);
    request?.failed(error);
  }
  function send(message: unknown) {
    if (disposed || !worker) return;
    try {
      worker.postMessage(message);
    } catch {
      const error = new Error('OpenRCT2 worker failed');
      close(error);
      throw error;
    }
  }
  return {
    start(next) {
      if (used || disposed) return Promise.reject(new Error('OpenRCT2 worker cannot be restarted'));
      used = true;
      request = next;
      const started = new Promise<void>((resolve, reject) => {
        resolveStart = resolve;
        rejectStart = reject;
      });
      if (next.signal.aborted) {
        abort();
        return started;
      }
      try {
        const current = options.createWorker();
        if (disposed || next.signal.aborted) {
          current.terminate();
          if (!disposed) abort();
          return started;
        }
        worker = current;
        listenWorker(current, {
          disposed: () => disposed,
          started() {
            if (!settled) {
              settled = true;
              resolveStart();
            }
          },
          firstFrame() {
            if (sawFrame) return;
            sawFrame = true;
            try {
              next.firstFrame();
            } catch {
              fail();
            }
          },
          failed: fail,
        });
        next.signal.addEventListener('abort', abort, { once: true });
        if (next.signal.aborted) {
          abort();
          return started;
        }
        current.postMessage(
          { type: 'start', canvas: options.canvas, files: next.files, paused: next.paused, settings: next.settings },
          [options.canvas],
        );
      } catch {
        close(new Error('OpenRCT2 worker failed'));
      }
      return started;
    },
    setPaused: (paused: boolean) => send({ type: 'pause', paused }),
    dispatchInput: (frame: ActionFrame) => send({ type: 'input', frame }),
    setVolume: (settings: PlayerSettings) => send({ type: 'settings', settings }),
    dispose: () => close(new DOMException('OpenRCT2 worker disposed', 'AbortError')),
  };
}
