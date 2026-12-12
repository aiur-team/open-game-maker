import { describe, expect, it, vi } from 'vitest';

import { createFreecivWorkerBridge, type FreecivWorkerOptions } from './index.js';

function fixture(overrides: Partial<FreecivWorkerOptions> = {}) {
  const workers: FakeWorker[] = [];
  const onSave = vi.fn();
  const onError = vi.fn();
  const onExit = vi.fn();
  const files = { '/data/ruleset': new Uint8Array([1, 2]), '/wg/restore.sav': new Uint8Array([3]) };
  const bridge = createFreecivWorkerBridge({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    },
    files: () => files,
    maxFilesBytes: 32,
    maxSaveBytes: 4,
    onSave,
    onError,
    onExit,
    ...overrides,
  });
  return { bridge, workers, files, onSave, onError, onExit };
}

class FakeWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  send(data: unknown) {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

describe('Freeciv local-worker bridge', () => {
  it('starts with copied files, then connects only to the worker listening port', () => {
    const close = vi.fn();
    const port1 = { close, dispatchEvent: vi.fn() } as unknown as MessagePort;
    const port2 = { close: vi.fn() } as unknown as MessagePort;
    const { bridge, workers, files } = fixture({ createChannel: () => ({ port1, port2 }) });
    const args = ['--file', '/wg/restore.sav'];
    expect(bridge.hooks.wgServerExited()).toBe(true);
    expect(bridge.hooks.wgStartServer(args)).toBe(true);
    const worker = workers[0]!;
    const [message, transfers] = worker.postMessage.mock.calls[0]!;
    expect(message).toEqual({ type: 'start', args, files });
    expect(transfers).toEqual([message.files['/data/ruleset'].buffer, message.files['/wg/restore.sav'].buffer]);
    args[0] = 'changed';
    files['/data/ruleset'][0] = 9;
    expect(message.args[0]).toBe('--file');
    expect([...message.files['/data/ruleset']]).toEqual([1, 2]);
    expect(bridge.hooks.wgServerExited()).toBe(false);
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    expect(bridge.hooks.wgPipe.connect(5556)).toBeNull();
    worker.send({ type: 'listening', port: 5556 });
    expect(bridge.hooks.wgPipe.connect(5557)).toBeNull();
    expect(bridge.hooks.wgPipe.connect(5556)).toBe(port1);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'connect', port: port2 }, [port2]);
    bridge.hooks.wgStopServer();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect((vi.mocked(port1.dispatchEvent).mock.calls[0]![0] as MessageEvent).data).toBeNull();
    expect(bridge.hooks.wgServerExited()).toBe(true);
    expect(bridge.hooks.wgPipe.connect(5556)).toBeNull();
  });

  it('delivers only nonempty, bounded save bytes and copies them for the caller', () => {
    const { bridge, workers, onSave, onError } = fixture();
    bridge.hooks.wgStartServer([]);
    const worker = workers[0]!;
    worker.send({ type: 'snapshotted' });
    worker.send({ type: 'saved', bytes: new Uint8Array() });
    worker.send({ type: 'saved', bytes: new Uint8Array(5) });
    worker.send({ type: 'saved', bytes: 'not bytes' });
    expect(onError).toHaveBeenCalledTimes(3);
    expect(onSave).not.toHaveBeenCalled();
    const bytes = new Uint8Array([4, 5]);
    worker.send({ type: 'saved', path: '/wg/snapshot.sav.gz', bytes });
    bytes.fill(0);
    expect([...onSave.mock.calls[0]![0]]).toEqual([4, 5]);
    bridge.dispose();
  });

  it('forgets a client port closed before the worker stops', () => {
    const close = vi.fn();
    const dispatchEvent = vi.fn();
    const port1 = { close, dispatchEvent } as unknown as MessagePort;
    const port2 = { close: vi.fn() } as unknown as MessagePort;
    const { bridge, workers } = fixture({ createChannel: () => ({ port1, port2 }) });
    bridge.hooks.wgStartServer([]);
    workers[0]!.send({ type: 'listening', port: 5556 });
    bridge.hooks.wgPipe.connect(5556)!.close();
    bridge.hooks.wgStopServer();
    expect(close).toHaveBeenCalledOnce();
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('does not treat a snapshot acknowledgement as a completed save', () => {
    const { bridge, workers, onSave } = fixture();
    expect(bridge.requestSnapshot()).toBe(false);
    bridge.hooks.wgStartServer([]);
    expect(bridge.requestSnapshot()).toBe(true);
    expect(workers[0]!.postMessage).toHaveBeenLastCalledWith({ type: 'snapshot' });
    workers[0]!.send({ type: 'snapshotted' });
    expect(onSave).not.toHaveBeenCalled();
    workers[0]!.send({ type: 'saved', bytes: new Uint8Array([7]) });
    expect(onSave).toHaveBeenCalledOnce();
    bridge.dispose();
  });

  it('accepts a save independently of the snapshot acknowledgement order', () => {
    const { bridge, workers, onSave } = fixture();
    bridge.hooks.wgStartServer([]);
    expect(bridge.requestSnapshot()).toBe(true);
    workers[0]!.send({ type: 'saved', bytes: new Uint8Array([7]) });
    workers[0]!.send({ type: 'snapshotted' });
    expect(onSave).toHaveBeenCalledOnce();
    bridge.dispose();
  });

  it('ignores late events and refuses to restart after a worker has been installed', () => {
    const { bridge, workers, onSave, onExit } = fixture();
    expect(bridge.hooks.wgStartServer([])).toBe(true);
    const oldHandler = workers[0]!.onmessage!;
    bridge.hooks.wgStopServer();
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    oldHandler({ data: { type: 'saved', bytes: new Uint8Array([1]) } } as MessageEvent<unknown>);
    oldHandler({ data: { type: 'exit', code: 1 } } as MessageEvent<unknown>);
    expect(onSave).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
    expect(bridge.hooks.wgServerExited()).toBe(true);
    bridge.dispose();
  });

  it('notifies an exit without ports after the worker event returns', async () => {
    const { bridge, workers, onExit } = fixture();
    bridge.hooks.wgStartServer([]);
    workers[0]!.send({ type: 'exit', code: 0 });
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();
    expect(onExit).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onExit).toHaveBeenCalledWith(0);
    expect(bridge.hooks.wgServerExited()).toBe(true);
    bridge.dispose();
    expect(bridge.hooks.wgStartServer([])).toBe(false);
  });

  it('rejects oversized startup data before creating a worker', async () => {
    const createWorker = vi.fn();
    const { bridge, onError } = fixture({ createWorker, maxFilesBytes: 2 });
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    expect(createWorker).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onError.mock.calls[0]![0].message).toContain('exceed');
    expect(bridge.hooks.wgServerExited()).toBe(true);
  });

  it('keeps the startup error when the caller disposes immediately after failure', () => {
    const { bridge, onError } = fixture({
      createWorker: () => {
        throw new Error('worker unavailable');
      },
    });
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    bridge.dispose();
    expect(onError.mock.calls[0]![0].message).toContain('worker unavailable');
  });

  it('does not install a worker if a startup factory disposes the bridge', () => {
    const neverCreated = vi.fn();
    const first = fixture({
      createWorker: neverCreated,
      files: () => {
        first.bridge.dispose();
        return {};
      },
    });
    expect(first.bridge.hooks.wgStartServer([])).toBe(false);
    expect(neverCreated).not.toHaveBeenCalled();
    const candidate = new FakeWorker();
    const second = fixture({
      createWorker: () => {
        second.bridge.dispose();
        return candidate as unknown as Worker;
      },
    });
    expect(second.bridge.hooks.wgStartServer([])).toBe(false);
    expect(candidate.terminate).toHaveBeenCalledOnce();
    expect(second.bridge.hooks.wgServerExited()).toBe(true);
  });

  it('closes both ports if the channel factory disposes the bridge', () => {
    const port1 = { close: vi.fn() } as unknown as MessagePort;
    const port2 = { close: vi.fn() } as unknown as MessagePort;
    const item = fixture({
      createChannel: () => {
        item.bridge.dispose();
        return { port1, port2 };
      },
    });
    item.bridge.hooks.wgStartServer([]);
    item.workers[0]!.send({ type: 'listening', port: 5556 });
    expect(item.bridge.hooks.wgPipe.connect(5556)).toBeNull();
    expect(port1.close).toHaveBeenCalledOnce();
    expect(port2.close).toHaveBeenCalledOnce();
    expect(item.workers[0]!.terminate).toHaveBeenCalledOnce();
    expect(item.onError).not.toHaveBeenCalled();
  });

  it('keeps the validated byte limits even if the options object changes', async () => {
    const worker = new FakeWorker();
    const onError = vi.fn();
    const options: FreecivWorkerOptions = {
      createWorker: () => worker as unknown as Worker,
      files: () => ({ '/data': new Uint8Array(3) }),
      maxFilesBytes: 2,
      maxSaveBytes: 2,
      onSave: vi.fn(),
      onError,
    };
    const bridge = createFreecivWorkerBridge(options);
    options.maxFilesBytes = Number.NaN;
    options.maxSaveBytes = Number.POSITIVE_INFINITY;
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    expect(onError.mock.calls[0]![0].message).toContain('exceed');
    options.files = () => ({ '/data': new Uint8Array([1, 2]) });
    expect(bridge.hooks.wgStartServer([])).toBe(true);
    worker.send({ type: 'saved', bytes: new Uint8Array(3) });
    expect(options.onSave).not.toHaveBeenCalled();
    expect(onError.mock.calls[1]![0].message).toContain('oversized');
    bridge.dispose();
  });

  it('cleans up after initial postMessage or message-deserialization failure', () => {
    const failedStart = new FakeWorker();
    failedStart.postMessage.mockImplementationOnce(() => {
      throw new Error('transfer failed');
    });
    const next = new FakeWorker();
    const createWorker = vi.fn().mockReturnValue(failedStart);
    const close = vi.fn();
    const dispatchEvent = vi.fn();
    const port1 = { close, dispatchEvent } as unknown as MessagePort;
    const port2 = { close: vi.fn() } as unknown as MessagePort;
    const first = fixture({ createWorker });
    expect(first.bridge.hooks.wgStartServer([])).toBe(false);
    expect(failedStart.terminate).toHaveBeenCalledOnce();
    expect(first.onError).toHaveBeenCalledOnce();
    expect(first.bridge.hooks.wgStartServer([])).toBe(false);
    first.bridge.dispose();
    const { bridge, onError } = fixture({
      createWorker: () => next as unknown as Worker,
      createChannel: () => ({ port1, port2 }),
    });
    expect(bridge.hooks.wgStartServer([])).toBe(true);
    next.send({ type: 'listening', port: 5556 });
    expect(bridge.hooks.wgPipe.connect(5556)).toBe(port1);
    next.onmessageerror?.({} as MessageEvent<unknown>);
    expect(next.terminate).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect((dispatchEvent.mock.calls[0]![0] as MessageEvent).data).toBeNull();
    expect(bridge.hooks.wgServerExited()).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
    bridge.dispose();
  });

  it('terminates a failed worker and requires a fresh frame', async () => {
    const { bridge, workers, onError } = fixture();
    bridge.hooks.wgStartServer([]);
    const preventDefault = vi.fn();
    const original = new Error('runtime load failed');
    workers[0]!.onerror?.({ preventDefault, error: original } as unknown as ErrorEvent);
    expect(preventDefault).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(onError.mock.calls[0]![0].message).toContain('worker failed');
    expect(onError.mock.calls[0]![0].cause).toBe(original);
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();
    expect(bridge.hooks.wgServerExited()).toBe(true);
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    bridge.dispose();
    expect(workers).toHaveLength(1);
  });

  it('retains worker event details when no error object is available', async () => {
    const { bridge, workers, onError } = fixture();
    bridge.hooks.wgStartServer([]);
    workers[0]!.onerror?.({
      preventDefault() {},
      message: 'load failed',
      filename: 'server-worker.js',
      lineno: 12,
      colno: 3,
    } as ErrorEvent);
    await Promise.resolve();
    expect(onError.mock.calls[0]![0].cause).toEqual({
      message: 'load failed',
      filename: 'server-worker.js',
      line: 12,
      column: 3,
    });
    bridge.dispose();
  });

  it('cleans up if a snapshot or port transfer fails', async () => {
    const { bridge, workers, onError } = fixture();
    bridge.hooks.wgStartServer([]);
    workers[0]!.postMessage.mockImplementationOnce(() => {
      throw new Error('failed');
    });
    expect(bridge.requestSnapshot()).toBe(false);
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(onError.mock.calls[0]![0].message).toContain('snapshot');
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    bridge.dispose();
    const second = fixture();
    second.bridge.hooks.wgStartServer([]);
    second.workers[0]!.send({ type: 'listening', port: 5556 });
    second.workers[0]!.postMessage.mockImplementationOnce(() => {
      throw new Error('failed');
    });
    expect(second.bridge.hooks.wgPipe.connect(5556)).toBeNull();
    expect(second.workers[0]!.terminate).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(second.onError.mock.calls[0]![0].message).toContain('connection');
    second.bridge.dispose();
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects invalid byte limit %s', (limit) => {
    expect(() => fixture({ maxFilesBytes: limit })).toThrow('byte limit');
    expect(() => fixture({ maxSaveBytes: limit })).toThrow('byte limit');
  });
});
