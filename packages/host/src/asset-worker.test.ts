import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAssetWorkers, workerBootstrap } from './asset-worker.js';
import type { AssetRequestOptions } from './asset-client.js';

const root = 'https://games.example.test/frame/game/build/';
const response = (body = new ArrayBuffer(2)) => ({ status: 200, headers: {}, body });

class FakeWorker extends EventTarget {
  sent: { message: unknown; transfer: Transferable[] }[] = [];
  terminated = false;
  constructor(
    readonly url: string | URL,
    readonly options?: WorkerOptions,
  ) {
    super();
  }
  postMessage(message: unknown, transfer: Transferable[]) {
    this.sent.push({ message, transfer: Array.from(transfer) });
  }
  terminate() {
    this.terminated = true;
  }
}

class FakePort extends EventTarget {
  peer?: FakePort;
  private closed = false;
  postMessage(data: unknown) {
    const peer = this.peer;
    queueMicrotask(() => {
      if (peer && !peer.closed) peer.dispatchEvent(new MessageEvent('message', { data }));
    });
  }
  start() {}
  close() {
    this.closed = true;
  }
}

class FakeChannel {
  private readonly first = new FakePort();
  private readonly second = new FakePort();
  constructor() {
    this.first.peer = this.second;
    this.second.peer = this.first;
  }
  get port1() {
    return this.first;
  }
  get port2() {
    return this.second;
  }
}

beforeEach(() => {
  vi.stubGlobal('MessageChannel', FakeChannel);
  vi.stubGlobal('MessagePort', FakePort);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('authenticated classic worker prototype', () => {
  it('keeps a worker source alive while its authenticated download reports progress', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let finish!: (value: ReturnType<typeof response>) => void;
    const request = vi.fn<(path: string, options: AssetRequestOptions) => Promise<ReturnType<typeof response>>>(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const adapter = installAssetWorkers(root, { request });
    const worker = new Worker('worker.js') as unknown as FakeWorker;
    const progress = request.mock.calls[0]![1] as AssetRequestOptions & { onProgress?: () => void };
    await vi.advanceTimersByTimeAsync(25_000);
    progress.onProgress?.();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(worker.terminated).toBe(false);
    finish(response());
    await Promise.resolve();
    expect(worker.sent).toHaveLength(1);
    adapter.dispose();
  });

  it('keeps a worker source queued while other frame transfers make progress', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const request = vi.fn<(path: string, options: AssetRequestOptions) => Promise<ReturnType<typeof response>>>(
      () => new Promise(() => undefined),
    );
    const adapter = installAssetWorkers(root, { request });
    const worker = new Worker('worker.js') as unknown as FakeWorker;
    await vi.advanceTimersByTimeAsync(290_000);
    request.mock.calls[0]![1].onQueueProgress?.();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(worker.terminated).toBe(false);
    adapter.dispose();
  });
  it('returns a native worker immediately and transfers only authenticated script bytes', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let resolve!: (value: ReturnType<typeof response>) => void;
    const request = vi.fn<(path: string, options: AssetRequestOptions) => Promise<ReturnType<typeof response>>>(
      () => new Promise<ReturnType<typeof response>>((done) => (resolve = done)),
    );
    const privatePort = new MessageChannel().port1;
    const adapter = installAssetWorkers(root, { request, privatePort } as { request: typeof request });
    const spy = vi.spyOn(FakeWorker.prototype, 'postMessage');
    const interceptPort1 = vi.spyOn(FakeChannel.prototype, 'port1', 'get');
    const interceptPort2 = vi.spyOn(FakeChannel.prototype, 'port2', 'get');
    const worker = new Worker('./worker.js');
    expect(worker).toBeInstanceOf(FakeWorker);
    const fake = worker as unknown as FakeWorker;
    expect(fake.sent).toEqual([]);
    expect(request.mock.calls[0]![0]).toBe('worker.js');
    const bytes = new ArrayBuffer(3);
    resolve(response(bytes));
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    expect(fake.sent[0]!.message).toMatchObject({ source: bytes, __ogmWorkerBootstrap: expect.any(String) });
    expect(fake.sent[0]!.transfer[0]).toBe(bytes);
    expect(fake.sent[0]!.transfer[1]).toBeInstanceOf(MessagePort);
    expect(fake.sent[0]!.transfer.some((item) => item === privatePort)).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(interceptPort1).not.toHaveBeenCalled();
    expect(interceptPort2).not.toHaveBeenCalled();
    worker.terminate();
    expect(fake.terminated).toBe(true);
    expect(revoke).toHaveBeenCalledWith('blob:bootstrap');
    adapter.dispose();
    privatePort.close();
    expect(globalThis.Worker).toBe(FakeWorker);
  });

  it('releases a self-closing worker through its private control port', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const request = vi.fn().mockImplementation(() => Promise.resolve(response()));
    const adapter = installAssetWorkers(root, { request });
    const interceptData = vi.spyOn(MessageEvent.prototype, 'data', 'get');
    for (let index = 0; index < 20; index += 1) {
      const fake = new Worker('worker.js') as unknown as FakeWorker;
      await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
      const control = fake.sent[0]!.transfer[1] as MessagePort;
      control.postMessage({ type: 'closed' });
      await vi.waitFor(() => expect(revoke).toHaveBeenCalledTimes(index + 1));
      expect(fake.terminated).toBe(false);
      control.close();
    }
    expect(interceptData).not.toHaveBeenCalled();
    adapter.dispose();
  });

  it('does not expose bookkeeping or control ports through patched Set methods', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetWorkers(root, { request: vi.fn().mockResolvedValue(response()) });
    const leaked: unknown[] = [];
    const add = Set.prototype.add;
    const has = Set.prototype.has;
    const remove = Set.prototype.delete;
    const capture = (value: unknown) => {
      if (
        value &&
        typeof value === 'object' &&
        'worker' in value &&
        (value as { worker: unknown }).worker instanceof FakeWorker
      )
        leaked.push(value);
    };
    const addSpy = vi.spyOn(Set.prototype, 'add').mockImplementation(function (this: Set<unknown>, value: unknown) {
      capture(value);
      return add.call(this, value);
    });
    const hasSpy = vi.spyOn(Set.prototype, 'has').mockImplementation(function (this: Set<unknown>, value: unknown) {
      capture(value);
      return has.call(this, value);
    });
    const deleteSpy = vi.spyOn(Set.prototype, 'delete').mockImplementation(function (
      this: Set<unknown>,
      value: unknown,
    ) {
      capture(value);
      return remove.call(this, value);
    });
    try {
      const worker = new Worker('worker.js') as unknown as FakeWorker;
      await vi.waitFor(() => expect(worker.sent).toHaveLength(1));
      (worker.sent[0]!.transfer[1] as MessagePort).postMessage({ type: 'closed' });
      await vi.waitFor(() => expect(revoke).toHaveBeenCalledOnce());
      adapter.dispose();
      expect(leaked).toHaveLength(0);
    } finally {
      addSpy.mockRestore();
      hasSpy.mockRestore();
      deleteSpy.mockRestore();
      adapter.dispose();
    }
  });

  it('does not hand the bootstrap callback to a patched Promise.then', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let resolve!: (value: ReturnType<typeof response>) => void;
    const request = vi.fn<() => Promise<ReturnType<typeof response>>>(() => new Promise((done) => (resolve = done)));
    const adapter = installAssetWorkers(root, { request });
    const original = Promise.prototype.then;
    let exposed = false;
    Promise.prototype.then = function (this: Promise<unknown>, onFulfilled, onRejected) {
      if (typeof onFulfilled === 'function' && String(onFulfilled).includes('__ogmWorkerBootstrap')) exposed = true;
      return original.call(this, onFulfilled, onRejected);
    } as typeof Promise.prototype.then;
    let worker: FakeWorker;
    try {
      worker = new Worker('worker.js') as unknown as FakeWorker;
    } finally {
      Promise.prototype.then = original;
    }
    resolve(response());
    await vi.waitFor(() => expect(worker.sent).toHaveLength(1));
    expect(exposed).toBe(false);
    worker.terminate();
    adapter.dispose();
  });

  it('does not expose the bootstrap secret or control port to patched serialization and iterators', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    class NativeBlobModel {
      constructor(parts: Iterable<BlobPart>) {
        for (const part of parts) void part;
      }
    }
    vi.stubGlobal('Blob', NativeBlobModel);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let resolve!: (value: ReturnType<typeof response>) => void;
    const request = vi.fn<() => Promise<ReturnType<typeof response>>>(() => new Promise((done) => (resolve = done)));
    const adapter = installAssetWorkers(root, { request });
    const originalStringify = JSON.stringify;
    const originalIterator = Array.prototype[Symbol.iterator];
    let leakedJson = false;
    let leakedSource = false;
    let leakedPort = false;
    JSON.stringify = function (value: unknown, ...args: unknown[]) {
      if (typeof value === 'string' && /^[0-9a-f]{32}$/u.test(value)) leakedJson = true;
      return originalStringify(value, ...(args as []));
    } as typeof JSON.stringify;
    Array.prototype[Symbol.iterator] = function () {
      if (this.some((value: unknown) => typeof value === 'string' && value.includes('__ogmWorkerBootstrap')))
        leakedSource = true;
      if (this.some((value: unknown) => value instanceof FakePort)) leakedPort = true;
      return originalIterator.call(this);
    };
    let worker: FakeWorker;
    try {
      worker = new Worker('worker.js') as unknown as FakeWorker;
      resolve(response());
      await Promise.resolve();
    } finally {
      JSON.stringify = originalStringify;
      Array.prototype[Symbol.iterator] = originalIterator;
    }
    expect(worker.sent).toHaveLength(1);
    expect({ leakedJson, leakedSource }).toEqual({ leakedJson: false, leakedSource: false });
    expect(leakedPort).toBe(false);
    worker.terminate();
    adapter.dispose();
  });

  it('aborts a terminated pending worker and ignores a late source', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let resolve!: (value: ReturnType<typeof response>) => void;
    const request = vi.fn<(path: string, options: AssetRequestOptions) => Promise<ReturnType<typeof response>>>(
      () => new Promise<ReturnType<typeof response>>((done) => (resolve = done)),
    );
    const adapter = installAssetWorkers(root, { request });
    const worker = new Worker('worker.js');
    const fake = worker as unknown as FakeWorker;
    worker.terminate();
    expect(request.mock.calls[0]![1].signal?.aborted).toBe(true);
    resolve(response());
    await Promise.resolve();
    expect(fake.sent).toEqual([]);
    adapter.dispose();
  });

  it('passes classic local blobs to native workers and refuses external and unverifiable module blobs', () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const request = vi.fn();
    const adapter = installAssetWorkers(root, { request });
    expect(new Worker('blob:https://games.example.test/123')).toBeInstanceOf(FakeWorker);
    expect(() => new Worker('https://evil.example/worker.js')).toThrow('unsupported');
    expect(() => new Worker('blob:https://games.example.test/123', { type: 'module' })).toThrow('authenticated source');
    expect(request).not.toHaveBeenCalled();
    adapter.dispose();
  });

  it('authorizes a self-contained module through a classic bootstrap', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:module-bootstrap');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const encoded = new TextEncoder().encode('// import "not-a-module"\nexport const value = 42;');
    const source = new ArrayBuffer(encoded.length);
    new Uint8Array(source).set(encoded);
    const adapter = installAssetWorkers(root, { request: vi.fn().mockResolvedValue(response(source)) });
    const worker = new Worker('./worker.js', { type: 'module' });
    const fake = worker as unknown as FakeWorker;
    expect(fake.options?.type).toBe('classic');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    expect(fake.sent[0]!.transfer[0]).toBe(source);
    worker.terminate();
    expect(revoke).toHaveBeenCalledWith('blob:module-bootstrap');
    adapter.dispose();
  });

  it.each([
    'import "./dep.js";',
    'export { value } from "./dep.js";',
    'const value = import("./dep.js");',
    'self.postMessage(import.meta.url);',
  ])('rejects module worker imports and import.meta before execution: %s', async (code) => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:module-bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const encoded = new TextEncoder().encode(code);
    const source = new ArrayBuffer(encoded.length);
    new Uint8Array(source).set(encoded);
    const adapter = installAssetWorkers(root, { request: vi.fn().mockResolvedValue(response(source)) });
    const worker = new Worker('./worker.js', { type: 'module' });
    let terminatedWhenReported: boolean | undefined;
    const failure = vi.fn(() => {
      terminatedWhenReported = (worker as unknown as FakeWorker).terminated;
    });
    worker.addEventListener('error', failure);
    await vi.waitFor(() => expect(failure).toHaveBeenCalledOnce());
    expect(terminatedWhenReported).toBe(false);
    expect((worker as unknown as FakeWorker).sent).toEqual([]);
    expect((worker as unknown as FakeWorker).terminated).toBe(true);
    adapter.dispose();
  });

  it('keeps a running worker available after an uncaught application error', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetWorkers(root, { request: vi.fn().mockResolvedValue(response()) });
    const worker = new Worker('worker.js') as unknown as FakeWorker;
    await vi.waitFor(() => expect(worker.sent).toHaveLength(1));
    (worker.sent[0]!.transfer[1] as MessagePort).postMessage({ type: 'ready' });
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledOnce());
    worker.dispatchEvent(new ErrorEvent('error', { message: 'application error' }));
    expect(worker.terminated).toBe(false);
    adapter.dispose();
    expect(worker.terminated).toBe(true);
  });

  it('surfaces an authenticated source failure to the worker caller', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetWorkers(root, { request: vi.fn().mockRejectedValue(new Error('denied')) });
    const worker = new Worker('worker.js');
    const failure = vi.fn();
    worker.addEventListener('error', failure);
    await vi.waitFor(() => expect(failure).toHaveBeenCalledOnce());
    expect((worker as unknown as FakeWorker).terminated).toBe(true);
    adapter.dispose();
  });

  it('confines worker fetches to the selected build and aborts outstanding reads on termination', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const request = vi
      .fn<(path: string, options: AssetRequestOptions) => Promise<ReturnType<typeof response>>>()
      .mockResolvedValueOnce(response())
      .mockImplementationOnce(() => new Promise(() => undefined));
    const adapter = installAssetWorkers(root, { request });
    const worker = new Worker('sub/worker.js') as unknown as FakeWorker;
    await vi.waitFor(() => expect(worker.sent).toHaveLength(1));
    const port = worker.sent[0]!.transfer[1] as MessagePort;
    const replies: unknown[] = [];
    port.addEventListener('message', (event: MessageEvent) => replies.push(event.data));
    port.start();
    port.postMessage({ type: 'fetch', id: '0', method: 'GET', url: '../../other/secrets.json' });
    await vi.waitFor(() => expect(replies).toContainEqual({ type: 'fetch-error', id: '0' }));
    expect(request).toHaveBeenCalledTimes(1);
    port.postMessage({ type: 'fetch', id: '1', method: 'GET', url: './model.bin' });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1]![0]).toBe('sub/model.bin');
    expect(request.mock.calls[1]![1].maximumBytes).toBe(16 * 1024 * 1024);
    request.mock.calls[1]![1].onProgress?.();
    await vi.waitFor(() => expect(replies).toContainEqual({ type: 'fetch-progress', id: '1' }));
    const signal = request.mock.calls[1]![1].signal!;
    worker.terminate();
    expect(signal.aborted).toBe(true);
    adapter.dispose();
  });

  it('keeps broker-queued worker reads alive while another authenticated read progresses', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const request = vi
      .fn<(path: string, options: AssetRequestOptions) => Promise<ReturnType<typeof response>>>()
      .mockResolvedValueOnce(response())
      .mockImplementation(() => new Promise(() => undefined));
    const adapter = installAssetWorkers(root, { request });
    const worker = new Worker('worker.js') as unknown as FakeWorker;
    await vi.waitFor(() => expect(worker.sent).toHaveLength(1));
    const port = worker.sent[0]!.transfer[1] as MessagePort;
    const replies: unknown[] = [];
    port.addEventListener('message', (event: MessageEvent) => replies.push(event.data));
    port.start();
    port.postMessage({ type: 'fetch', id: '0', method: 'GET', url: 'a.bin' });
    port.postMessage({ type: 'fetch', id: '1', method: 'GET', url: 'b.bin' });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    request.mock.calls[1]![1].onProgress?.();
    await vi.waitFor(() => expect(replies).toContainEqual({ type: 'fetch-queued', id: '1' }));
    adapter.dispose();
  });

  it('replays queued data and transferred ports in order after locking network APIs', () => {
    const secret = 'a'.repeat(32);
    let receive!: (event: { data: unknown; ports: unknown[]; stopImmediatePropagation(): void }) => void;
    const replay: unknown[] = [];
    const port = new MessageChannel().port1;
    const control = { postMessage: vi.fn(), close: vi.fn(), start: vi.fn(), onmessage: null };
    const microtasks: (() => void)[] = [];
    const self = {
      addEventListener: (_name: string, listener: typeof receive) => (receive = listener),
      removeEventListener: vi.fn(),
      dispatchEvent: (event: unknown) => replay.push(event),
      close: vi.fn(),
    };
    const run = vi.fn(() => {
      expect((self as { fetch?: unknown }).fetch).toBeTypeOf('function');
      expect((self as { importScripts?: unknown }).importScripts).toBeUndefined();
    });
    class ReplayMessage {
      constructor(
        readonly type: string,
        readonly init: unknown,
      ) {}
      get data() {
        return undefined;
      }
    }
    runInNewContext(workerBootstrap(secret), {
      self,
      importScripts: run,
      URL: { createObjectURL: () => 'blob:source', revokeObjectURL: vi.fn() },
      Blob,
      Object,
      ArrayBuffer,
      MessagePort,
      MessageEvent: ReplayMessage,
      Request,
      Response,
      Headers,
      fetch,
      EventTarget: Object.getPrototypeOf(Object.getPrototypeOf(new Request(root).signal)).constructor,
      Promise,
      Map,
      Date,
      setTimeout,
      clearTimeout,
      queueMicrotask: (task: () => void) => microtasks.push(task),
    });
    const first = { bytes: new Uint8Array([1, 2]) };
    const stop = vi.fn();
    receive({ data: first, ports: [port], stopImmediatePropagation: stop });
    receive({ data: 'second', ports: [], stopImmediatePropagation: stop });
    receive({
      data: { __ogmWorkerBootstrap: secret, source: new ArrayBuffer(1), base: root + 'worker.js' },
      ports: [control],
      stopImmediatePropagation: stop,
    });
    const notify = control.postMessage;
    const closeControl = control.close;
    control.postMessage = vi.fn();
    control.close = vi.fn();
    expect(run).not.toHaveBeenCalled();
    microtasks.shift()?.();
    expect(run).toHaveBeenCalledWith('blob:source');
    expect(notify).toHaveBeenCalledWith({ type: 'ready' });
    expect(replay).toHaveLength(2);
    expect(replay[0]).toMatchObject({ type: 'message', init: { data: first, ports: [port] } });
    expect(replay[1]).toMatchObject({ type: 'message', init: { data: 'second' } });
    expect(stop).toHaveBeenCalledTimes(3);
    self.close();
    expect(notify).toHaveBeenCalledWith({ type: 'closed' });
    expect(closeControl).toHaveBeenCalledOnce();
    expect(control.postMessage).not.toHaveBeenCalled();
    expect(control.close).not.toHaveBeenCalled();
    port.close();
  });

  it('uses a private captured port for worker fetches, including cancellation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const schedule = vi.spyOn(globalThis, 'setTimeout');
    const secret = 'c'.repeat(32);
    let receive!: (event: { data: unknown; ports: unknown[]; stopImmediatePropagation(): void }) => void;
    const control = {
      postMessage: vi.fn(),
      close: vi.fn(),
      start: vi.fn(),
      onmessage: null as ((event: MessageEvent) => void) | null,
    };
    const self: {
      fetch?: typeof fetch;
      close(): void;
      addEventListener(_name: string, listener: typeof receive): void;
      removeEventListener(): void;
    } = {
      close: vi.fn(),
      addEventListener: (_name, listener) => {
        receive = listener;
      },
      removeEventListener: vi.fn(),
    };
    const tasks: (() => void)[] = [];
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:source');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    runInNewContext(workerBootstrap(secret), {
      self,
      importScripts: vi.fn(),
      URL,
      Blob,
      Object,
      ArrayBuffer,
      MessagePort,
      MessageEvent,
      Request,
      Response,
      Headers,
      fetch,
      EventTarget: Object.getPrototypeOf(Object.getPrototypeOf(new Request(root).signal)).constructor,
      Promise,
      Map,
      setTimeout,
      clearTimeout,
      Date,
      queueMicrotask: (task: () => void) => tasks.push(task),
    });
    receive({
      data: { __ogmWorkerBootstrap: secret, source: new ArrayBuffer(1), base: root + 'sub/worker.js' },
      ports: [control],
      stopImmediatePropagation: vi.fn(),
    });
    tasks.shift()?.();
    const send = control.postMessage;
    control.postMessage = vi.fn();
    const responsePromise = self.fetch!('model.bin');
    expect(send).toHaveBeenCalledWith({ type: 'fetch', id: '0', url: root + 'sub/model.bin', method: 'GET' });
    const getter = vi.spyOn(MessageEvent.prototype, 'data', 'get');
    control.onmessage!(
      new MessageEvent('message', {
        data: {
          type: 'fetch-result',
          id: '0',
          status: 200,
          headers: { 'x-ogm-asset-content-type': 'text/plain' },
          body: new TextEncoder().encode('ok').buffer,
        },
      }),
    );
    expect(getter).not.toHaveBeenCalled();
    getter.mockRestore();
    const result = await responsePromise;
    expect(result.url).toBe(root + 'sub/model.bin');
    expect(result.clone().url).toBe(result.url);
    expect(await result.text()).toBe('ok');
    expect(result.headers.get('content-type')).toBe('text/plain');
    const abort = new AbortController();
    const canceled = self.fetch!('next.bin', { signal: abort.signal });
    abort.abort();
    await expect(canceled).rejects.toBeDefined();
    expect(send).toHaveBeenCalledWith({ type: 'cancel', id: '1' });
    expect(control.postMessage).not.toHaveBeenCalled();

    send.mockClear();
    const requests = Array.from({ length: 9 }, (_, index) => self.fetch!(`item-${index}.bin`));
    expect(send).toHaveBeenCalledTimes(8);
    const queuedAbort = new AbortController();
    const queued = self.fetch!('queued.bin', { signal: queuedAbort.signal });
    queuedAbort.abort();
    await expect(queued).rejects.toBeDefined();
    expect(send).toHaveBeenCalledTimes(8);
    const respond = (id: string) =>
      control.onmessage!(
        new MessageEvent('message', {
          data: { type: 'fetch-result', id, status: 200, headers: {}, body: new ArrayBuffer(0) },
        }),
      );
    respond('2');
    expect(send).toHaveBeenCalledTimes(9);
    expect(send).toHaveBeenLastCalledWith({ type: 'fetch', id: '10', url: root + 'sub/item-8.bin', method: 'GET' });
    for (let id = 3; id <= 10; id++) respond(String(id));
    await Promise.all(requests);

    const slow = self.fetch!('slow.bin');
    const slowId = (send.mock.calls.at(-1)![0] as { id: string }).id;
    await vi.advanceTimersByTimeAsync(30_000);
    control.onmessage!(new MessageEvent('message', { data: { type: 'fetch-progress', id: slowId } }));
    await vi.advanceTimersByTimeAsync(30_000);
    control.onmessage!(
      new MessageEvent('message', {
        data: { type: 'fetch-result', id: slowId, status: 200, headers: {}, body: new ArrayBuffer(0) },
      }),
    );
    await expect(slow).resolves.toMatchObject({ status: 200 });

    send.mockClear();
    const longQueue = Array.from({ length: 9 }, (_, index) => self.fetch!(`long-${index}.bin`));
    const longOutcomes = Promise.allSettled(longQueue);
    const ids = send.mock.calls.slice(0, 8).map(([message]) => (message as { id: string }).id);
    await vi.advanceTimersByTimeAsync(290_000);
    schedule.mockClear();
    for (const [index, id] of ids.entries())
      control.onmessage!(
        new MessageEvent('message', { data: { type: index < 4 ? 'fetch-progress' : 'fetch-queued', id } }),
      );
    expect(schedule.mock.calls.length).toBeLessThanOrEqual(9);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(send).toHaveBeenCalledTimes(8);
    respond(ids[0]!);
    const queuedMessage = send.mock.calls.find(([message]) => message.url?.endsWith('long-8.bin'))?.[0] as
      { id: string } | undefined;
    expect(queuedMessage).toBeDefined();
    respond(queuedMessage!.id);
    for (const id of ids.slice(1)) respond(id);
    const longResults = await longOutcomes;
    expect(longResults.every((entry) => entry.status === 'fulfilled')).toBe(true);

    try {
      send.mockClear();
      const stalled = Array.from({ length: 9 }, (_, index) => self.fetch!(`stalled-${index}.bin`));
      const outcomes = Promise.allSettled(stalled);
      expect(send).toHaveBeenCalledTimes(8);
      await vi.advanceTimersByTimeAsync(305_000);
      expect((await outcomes).every((outcome) => outcome.status === 'rejected')).toBe(true);
      expect(send.mock.calls.some(([value]) => value.type === 'fetch' && value.url.endsWith('stalled-8.bin'))).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  function bootstrapQueue(globals: Record<string, unknown> = {}) {
    let receive!: (event: { data: unknown; ports: unknown[]; stopImmediatePropagation(): void }) => void;
    const close = vi.fn();
    const self = { addEventListener: (_name: string, listener: typeof receive) => (receive = listener), close };
    runInNewContext(workerBootstrap('b'.repeat(32)), {
      self,
      importScripts: vi.fn(),
      URL: { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() },
      Blob,
      Object,
      ArrayBuffer,
      MessagePort,
      ...globals,
    });
    return { enqueue: (data: unknown) => receive({ data, ports: [], stopImmediatePropagation: vi.fn() }), close };
  }

  it('fails closed when too many messages arrive before the source', () => {
    const { enqueue, close } = bootstrapQueue();
    for (let index = 0; index < 128; index += 1) enqueue('message');
    expect(() => enqueue('message')).toThrow('queue limit');
    expect(close).toHaveBeenCalled();
  });

  it('admits canvas and bitmap transfers while enforcing their pixel budget', () => {
    class OffscreenCanvas {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
    }
    class ImageBitmap {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
    }
    const { enqueue, close } = bootstrapQueue({ OffscreenCanvas, ImageBitmap });
    expect(() => enqueue({ canvas: new OffscreenCanvas(800, 600), bitmap: new ImageBitmap(800, 600) })).not.toThrow();
    expect(() => enqueue({ canvas: new OffscreenCanvas(2048, 1024) })).toThrow('queue limit');
    expect(close).toHaveBeenCalledOnce();
  });

  it('charges the whole backing buffer of a queued view once per message', () => {
    const { enqueue, close } = bootstrapQueue();
    const shared = new ArrayBuffer(5 * 1024 * 1024);
    expect(() => enqueue({ views: [new Uint8Array(shared), new Uint8Array(shared)], buffer: shared })).not.toThrow();
    const partial = new Uint8Array(new ArrayBuffer(4 * 1024 * 1024), 0, 1);
    expect(() => enqueue({ partial })).toThrow('queue limit');
    expect(close).toHaveBeenCalledOnce();
  });
});
