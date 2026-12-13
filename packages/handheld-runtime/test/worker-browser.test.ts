import { resolveObjectURL } from 'node:buffer';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker as Thread, type Transferable } from 'node:worker_threads';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBrowserWorker, createNativeWorker } from '../js/host/worker.js';

const bundleBase = new URL('./fixtures/', import.meta.url);
const modulePath = 'browser-mailbox-worker.mjs';
let gate: Int32Array<SharedArrayBuffer>;
let cleanup: (() => void) | undefined;
const done: Promise<number>[] = [];

// Run the browser bootstrap and bundled module in a real worker thread with
// the dedicated worker globals the bootstrap uses.
class WorkerThread {
  readonly thread: Thread;
  onerror: ((event: { message: string }) => void) | null = null;

  constructor(url: string, options: WorkerOptions) {
    expect(options.type).toBe('module');
    this.thread = new Thread(
      `
const { parentPort, workerData } = require('node:worker_threads');
globalThis.onmessage = null;
globalThis.testGate = workerData.gate;
globalThis.addEventListener = (type, listener, options) => {
  if (type === 'message') parentPort[options?.once ? 'once' : 'on'](type, data => listener({ data }));
  if (type === 'unhandledrejection') process.on('unhandledRejection', reason => listener({ reason }));
};
workerData.bootstrap.text().then(source => (0, eval)(source));
`,
      { eval: true, workerData: { bootstrap: resolveObjectURL(url), gate } },
    );
    this.thread.on('error', (error) => {
      this.onerror?.({ message: error instanceof Error ? error.message : String(error) });
    });
  }

  postMessage(data: unknown, transfer?: Transferable[]): void {
    this.thread.postMessage(data, transfer);
  }

  terminate(): void {
    done.push(this.thread.terminate());
  }
}

beforeEach(() => {
  gate = new Int32Array(new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT));
  vi.stubGlobal('Worker', WorkerThread);
});

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await Promise.all(done.splice(0));
  vi.unstubAllGlobals();
});

it('exposes the native worker channel for the handheld host', () => {
  const channel = { start: vi.fn(), postMessage: vi.fn(), takeMessage: vi.fn(), terminate: vi.fn() };
  expect(createNativeWorker({ worker: channel })).toBe(channel);
});

it('can start a worker after the Mini shim blocks direct Worker access', async () => {
  const worker = createBrowserWorker(bundleBase);
  cleanup = () => worker.terminate();
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    get() {
      throw new TypeError('Mini subset: Worker is unavailable');
    },
  });
  worker.start(modulePath);
  worker.postMessage(undefined);
  await vi.waitFor(() => expect(worker.takeMessage()).toEqual({ data: undefined }));
});

it('coalesces both mailboxes, copies input at post time and delivers undefined', async () => {
  const worker = createBrowserWorker(bundleBase);
  cleanup = () => worker.terminate();
  worker.start('./' + modulePath);
  worker.postMessage({ id: 1 });
  await vi.waitFor(() => expect(Atomics.load(gate, 0)).toBe(1));

  worker.postMessage({ id: 2 });
  const input = { id: 3, map: new Map([['ready', 1]]) };
  worker.postMessage(input);
  input.map.set('ready', 2);
  expect(() => worker.postMessage(() => {})).toThrow(expect.objectContaining({ name: 'DataCloneError' }));
  Atomics.store(gate, 0, 2);
  Atomics.notify(gate, 0);
  const reply = await vi.waitFor(() => {
    const value = worker.takeMessage();
    expect(value).toBeDefined();
    return value;
  });
  expect(reply).toEqual({ data: { seen: [1, 3], data: { id: 3, map: new Map([['ready', 1]]) } } });
  expect(worker.takeMessage()).toBeUndefined();

  worker.postMessage(undefined);
  await vi.waitFor(() => expect(worker.takeMessage()).toEqual({ data: undefined }));
});

it('reports module and handler failures and supports a fresh worker after termination', async () => {
  const worker = createBrowserWorker(bundleBase);
  cleanup = () => worker.terminate();
  expect(() => worker.start('../outside.mjs')).toThrow(TypeError);
  expect(() => worker.postMessage(undefined)).toThrow('has not been started');
  worker.start('missing-worker.mjs');
  await vi.waitFor(() => expect(() => worker.takeMessage()).toThrow('missing-worker.mjs'));
  expect(() => worker.postMessage({ initial: true })).not.toThrow();
  expect(() => worker.takeMessage()).toThrow('missing-worker.mjs');
  worker.terminate();
  expect(worker.takeMessage()).toBeUndefined();

  worker.start(modulePath);
  expect(() => worker.start(modulePath)).toThrow('already started');
  worker.postMessage({ id: -1 });
  await vi.waitFor(() => expect(() => worker.takeMessage()).toThrow('worker fixture failed'));
  expect(() => worker.postMessage({ id: 1 })).not.toThrow();
  expect(() => worker.takeMessage()).toThrow('worker fixture failed');
  worker.terminate();

  worker.start(modulePath);
  worker.postMessage({ id: -2 });
  await vi.waitFor(() => expect(() => worker.takeMessage()).toThrow('worker fixture rejected'));
});

it('does not release queued input while an earlier handler can still reject', async () => {
  const worker = createBrowserWorker(bundleBase);
  cleanup = () => worker.terminate();
  worker.start(modulePath);
  worker.postMessage({ id: -3 });
  await vi.waitFor(() => expect(Atomics.load(gate, 0)).toBe(1));
  worker.postMessage({ id: 9 });

  await delay(100);
  expect(Atomics.load(gate, 1)).toBe(0);
  Atomics.store(gate, 0, 2);
  Atomics.notify(gate, 0);
  await vi.waitFor(() => expect(() => worker.takeMessage()).toThrow('pending worker fixture rejected'));
  expect(Atomics.load(gate, 1)).toBe(0);
});

it('discards an input if a getter replaces its worker during cloning', async () => {
  const worker = createBrowserWorker(bundleBase);
  cleanup = () => worker.terminate();
  worker.start(modulePath);
  expect(() =>
    worker.postMessage({
      get id() {
        worker.terminate();
        worker.start(modulePath);
        worker.postMessage({ id: 4 });
        return 5;
      },
    }),
  ).toThrow('Worker changed while cloning message');
  await vi.waitFor(() => expect(worker.takeMessage()).toEqual({ data: { seen: [4], data: { id: 4 } } }));
});
