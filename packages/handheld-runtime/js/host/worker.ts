import type { GameWorker } from '../../../contracts/src/game.js';

type Message = { data: unknown };
type WorkerReply =
  { kind: 'ready' | 'input-ack' } | { kind: 'result'; data: unknown } | { kind: 'failed'; message: string };

/** Capture the channel before the handheld host hides the native ogm object. */
export function createNativeWorker(native: { worker: GameWorker }): GameWorker {
  return native.worker;
}

// A private port keeps the transport envelopes out of the game's worker globals.
// Each direction holds at most one in-flight message and one replaceable value.
const browserBootstrap = `
globalThis.addEventListener('message', async ({ data: { port, moduleUrl } }) => {
  let pending;
  let sending = false;
  let scheduled = false;
  const sendLatest = () => {
    scheduled = false;
    if (sending || !pending) return;
    port.postMessage(pending);
    pending = undefined;
    sending = true;
  };
  const fail = (error) => {
    port.postMessage({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
  };
  globalThis.postMessage = (data) => {
    pending = { kind: 'result', data: structuredClone(data) };
    if (!sending && !scheduled) {
      scheduled = true;
      queueMicrotask(sendLatest);
    }
  };
  globalThis.addEventListener('unhandledrejection', (event) => fail(event.reason));
  try {
    await import(moduleUrl);
  } catch (error) {
    fail(error);
    return;
  }
  port.onmessageerror = () => fail(new Error('Could not receive worker input'));
  port.onmessage = async ({ data: message }) => {
    if (message.kind === 'result-ack') {
      sending = false;
      sendLatest();
      return;
    }
    try {
      const handler = globalThis.onmessage;
      if (typeof handler === 'function') await handler.call(globalThis, { data: message.data });
      port.postMessage({ kind: 'input-ack' });
    } catch (error) {
      fail(error);
    }
  };
  port.postMessage({ kind: 'ready' });
}, { once: true });
`;

type BrowserSession = {
  worker: Worker;
  port: MessagePort;
  bootstrapUrl?: string;
  ready: boolean;
  busy: boolean;
  input?: Message;
  reply?: Message;
  error?: Error;
};

function moduleUrl(modulePath: string, bundleBase: string | URL): string {
  if (
    typeof modulePath !== 'string' ||
    !modulePath ||
    modulePath.includes('..') ||
    /[:\\]/u.test(modulePath) ||
    modulePath.includes('\0')
  ) {
    throw new TypeError('Worker module must be a bundle-relative path');
  }
  const parts = modulePath.replace(/^\.\//u, '').split('/');
  if (parts.some((part) => !part || part === '.')) {
    throw new TypeError('Worker module must be a bundle-relative path');
  }
  return new URL(parts.map(encodeURIComponent).join('/'), bundleBase).href;
}

/** Create the channel before installing the Mini realm's global guards. */
export function createBrowserWorker(bundleBase: string | URL): GameWorker {
  const WorkerConstructor = Worker;
  let session: BrowserSession | undefined;
  const revokeBootstrap = (current: BrowserSession) => {
    if (current.bootstrapUrl) URL.revokeObjectURL(current.bootstrapUrl);
    current.bootstrapUrl = undefined;
  };
  const stop = (current: BrowserSession) => {
    revokeBootstrap(current);
    current.worker.terminate();
    current.port.close();
    current.input = current.reply = undefined;
  };
  const fail = (current: BrowserSession, message: string) => {
    if (session !== current || current.error) return;
    current.error = new Error(message);
    stop(current);
  };
  const sendLatest = (current: BrowserSession) => {
    if (!current.ready || current.busy || !current.input) return;
    current.port.postMessage({ kind: 'input', data: current.input.data });
    current.input = undefined;
    current.busy = true;
  };

  return {
    start(modulePath) {
      if (session) throw new TypeError('Worker already started');
      const href = moduleUrl(modulePath, bundleBase);
      const bootstrapUrl = URL.createObjectURL(new Blob([browserBootstrap], { type: 'text/javascript' }));
      const channel = new MessageChannel();
      let worker: Worker;
      try {
        worker = new WorkerConstructor(bootstrapUrl, { type: 'module' });
      } catch (error) {
        URL.revokeObjectURL(bootstrapUrl);
        channel.port1.close();
        channel.port2.close();
        throw error;
      }
      const current: BrowserSession = { worker, port: channel.port1, bootstrapUrl, ready: false, busy: false };
      session = current;
      worker.onerror = (event) => fail(current, event.message || 'Game worker failed');
      current.port.onmessageerror = () => fail(current, 'Could not receive worker result');
      current.port.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        if (session !== current || current.error) return;
        switch (data.kind) {
          case 'ready':
            revokeBootstrap(current);
            current.ready = true;
            sendLatest(current);
            break;
          case 'input-ack':
            current.busy = false;
            sendLatest(current);
            break;
          case 'result':
            current.reply = { data: data.data };
            current.port.postMessage({ kind: 'result-ack' });
            break;
          case 'failed':
            fail(current, data.message);
        }
      };
      try {
        worker.postMessage({ port: channel.port2, moduleUrl: href }, [channel.port2]);
      } catch (error) {
        session = undefined;
        channel.port2.close();
        stop(current);
        throw error;
      }
    },
    postMessage(data) {
      const current = session;
      if (!current) throw new TypeError('Worker has not been started');
      if (current.error) throw current.error;
      const input = { data: structuredClone(data) };
      if (session !== current) throw new TypeError('Worker changed while cloning message');
      current.input = input;
      sendLatest(current);
    },
    takeMessage() {
      if (!session) return undefined;
      if (session.error) throw session.error;
      const reply = session.reply;
      session.reply = undefined;
      return reply;
    },
    terminate() {
      if (!session) return;
      if (!session.error) stop(session);
      session = undefined;
    },
  };
}
