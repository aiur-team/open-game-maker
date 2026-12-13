// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createFreecivWorkerBridge } from './index.js';

/** A local protocol peer; structuredClone enforces real transfer semantics without launching a game. */
class ProtocolWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  files: Record<string, Uint8Array> = {};
  args: string[] = [];
  port?: MessagePort;
  terminated = false;

  postMessage(value: unknown, transfer: Transferable[] = []) {
    const message = structuredClone(value, { transfer }) as {
      type: string;
      args: string[];
      files: Record<string, Uint8Array>;
      port: MessagePort;
    };
    if (message.type === 'start') {
      this.args = message.args;
      this.files = message.files;
      queueMicrotask(() => this.send({ type: 'listening', port: 5556 }));
    } else if (message.type === 'connect') {
      this.port = message.port;
    } else if (message.type === 'snapshot') {
      queueMicrotask(() => {
        this.send({ type: 'saved', bytes: new Uint8Array([8, 9]) });
        this.send({ type: 'snapshotted' });
      });
    }
  }

  send(data: unknown) {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }

  terminate() {
    this.terminated = true;
    this.port?.close();
  }
}

describe('Freeciv worker protocol', () => {
  it('transfers files and a real channel, delivers saves, and wakes the client when the worker fails', async () => {
    const worker = new ProtocolWorker();
    const data = new Uint8Array([1, 2]);
    const onSave = vi.fn();
    const onError = vi.fn();
    const bridge = createFreecivWorkerBridge({
      createWorker: () => worker as unknown as Worker,
      files: () => ({ '/data/ruleset': data }),
      maxFilesBytes: 8,
      maxSaveBytes: 8,
      onSave,
      onError,
    });

    expect(bridge.hooks.wgStartServer(['--file', '/wg/restore'])).toBe(true);
    expect(bridge.hooks.wgPipe.connect(5556)).toBeNull();
    await Promise.resolve();
    expect(worker.args).toEqual(['--file', '/wg/restore']);
    expect([...worker.files['/data/ruleset']!]).toEqual([1, 2]);
    expect([...data]).toEqual([1, 2]);

    const port = bridge.hooks.wgPipe.connect(5556)!;
    expect(worker.port).toBeDefined();
    let closed = false;
    const packet = new Promise<Uint8Array>((resolve) => {
      // This is the pinned port's relevant socket behavior: a null packet closes and wakes the client.
      port.onmessage = (event) => {
        if (event.data === null) {
          closed = true;
          port.close();
        } else {
          resolve(new Uint8Array(event.data as ArrayBuffer));
        }
      };
    });
    const bytes = new Uint8Array([3, 4]);
    worker.port!.postMessage(bytes.buffer, [bytes.buffer]);
    expect([...(await packet)]).toEqual([3, 4]);
    expect(bridge.requestSnapshot()).toBe(true);
    await Promise.resolve();
    expect([...onSave.mock.calls[0]![0]]).toEqual([8, 9]);

    worker.onerror?.({ preventDefault() {} } as ErrorEvent);
    expect(closed).toBe(true);
    expect(worker.terminated).toBe(true);
    await Promise.resolve();
    expect(onError).toHaveBeenCalledOnce();
    bridge.dispose();
  });

  it('reports a worker error before notifying the disconnected client', async () => {
    const workers: ProtocolWorker[] = [];
    const order: string[] = [];
    const onError = vi.fn(() => order.push('error'));
    const bridge = createFreecivWorkerBridge({
      createWorker: () => {
        const worker = new ProtocolWorker();
        workers.push(worker);
        return worker as unknown as Worker;
      },
      files: () => ({}),
      maxFilesBytes: 8,
      maxSaveBytes: 8,
      onSave: vi.fn(),
      onError,
    });
    bridge.hooks.wgStartServer([]);
    await Promise.resolve();
    const port = bridge.hooks.wgPipe.connect(5556)!;
    port.onmessage = (event) => {
      if (event.data === null) {
        order.push('disconnect');
        expect(bridge.hooks.wgStartServer([])).toBe(false);
      }
    };
    workers[0]!.onerror?.({ preventDefault() {} } as ErrorEvent);
    await Promise.resolve();
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(1);
    expect(onError).toHaveBeenCalledOnce();
    expect(order).toEqual(['error', 'disconnect']);
    bridge.dispose();
  });

  it('finishes old port notifications before a reentrant dispose returns', async () => {
    const worker = new ProtocolWorker();
    const order: string[] = [];
    const bridge = createFreecivWorkerBridge({
      createWorker: () => worker as unknown as Worker,
      files: () => ({}),
      maxFilesBytes: 8,
      maxSaveBytes: 8,
      onSave: vi.fn(),
      onError: () => {
        bridge.dispose();
        order.push('dispose returned');
      },
    });
    bridge.hooks.wgStartServer([]);
    await Promise.resolve();
    const port = bridge.hooks.wgPipe.connect(5556)!;
    port.onmessage = (event) => {
      if (event.data === null) order.push('disconnect');
    };
    worker.onerror?.({ preventDefault() {} } as ErrorEvent);
    expect(order).toEqual(['disconnect', 'dispose returned']);
    expect(worker.terminated).toBe(true);
  });

  it('closes all pending ports when the first disconnect disposes the bridge', () => {
    const worker = new ProtocolWorker();
    worker.postMessage = vi.fn();
    const order: string[] = [];
    const first = { close: vi.fn(), dispatchEvent: vi.fn() };
    const second = { close: vi.fn(() => order.push('second closed')), dispatchEvent: vi.fn() };
    const clients = [first, second];
    let index = 0;
    const bridge = createFreecivWorkerBridge({
      createWorker: () => worker as unknown as Worker,
      createChannel: () => ({ port1: clients[index++]!, port2: {} }) as unknown as MessageChannel,
      files: () => ({}),
      maxFilesBytes: 8,
      maxSaveBytes: 8,
      onSave: vi.fn(),
      onError: vi.fn(),
    });
    bridge.hooks.wgStartServer([]);
    worker.send({ type: 'listening', port: 5556 });
    bridge.hooks.wgPipe.connect(5556);
    bridge.hooks.wgPipe.connect(5556);
    first.dispatchEvent.mockImplementationOnce(() => {
      bridge.dispose();
      order.push('dispose returned');
      return true;
    });
    bridge.hooks.wgStopServer();
    expect(order).toEqual(['second closed', 'dispose returned']);
    expect(second.dispatchEvent).toHaveBeenCalledOnce();
  });

  it('refuses a start while the old port is being closed', () => {
    const workers: ProtocolWorker[] = [];
    const closes = [vi.fn(), vi.fn()];
    const ports = closes.map((close) => ({ close, dispatchEvent: vi.fn() }));
    let channel = 0;
    const bridge = createFreecivWorkerBridge({
      createWorker: () => {
        const worker = new ProtocolWorker();
        // These ports are intentionally fake; record transfers without structured cloning.
        worker.postMessage = vi.fn();
        workers.push(worker);
        return worker as unknown as Worker;
      },
      createChannel: () => ({ port1: ports[channel++]!, port2: {} }) as unknown as MessageChannel,
      files: () => ({}),
      maxFilesBytes: 8,
      maxSaveBytes: 8,
      onSave: vi.fn(),
      onError: vi.fn(),
    });
    bridge.hooks.wgStartServer([]);
    workers[0]!.send({ type: 'listening', port: 5556 });
    bridge.hooks.wgPipe.connect(5556);
    ports[0]!.dispatchEvent.mockImplementationOnce(() => {
      expect(bridge.hooks.wgStartServer([])).toBe(false);
      return true;
    });
    bridge.hooks.wgStopServer();
    expect(closes[0]).toHaveBeenCalledOnce();
    expect(closes[1]).not.toHaveBeenCalled();
    expect(bridge.hooks.wgServerExited()).toBe(true);
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    bridge.dispose();
    expect(workers).toHaveLength(1);
  });

  it('drains queued socket packets and the close sentinel after a normal worker exit', async () => {
    const worker = new ProtocolWorker();
    const order: string[] = [];
    const onExit = vi.fn(() => order.push('exit'));
    const bridge = createFreecivWorkerBridge({
      createWorker: () => worker as unknown as Worker,
      files: () => ({}),
      maxFilesBytes: 8,
      maxSaveBytes: 8,
      onSave: vi.fn(),
      onError: vi.fn(),
      onExit,
    });
    bridge.hooks.wgStartServer([]);
    await Promise.resolve();
    const port = bridge.hooks.wgPipe.connect(5556)!;
    const packets: (number[] | null)[] = [];
    const closed = new Promise<void>((resolve) => {
      port.onmessage = (event) => {
        if (event.data === null) {
          packets.push(null);
          port.close();
          order.push('socket handler finished');
          resolve();
        } else {
          packets.push([...new Uint8Array(event.data as ArrayBuffer)]);
        }
      };
    });
    worker.port!.postMessage(new Uint8Array([4, 5]).buffer);
    worker.port!.postMessage(null);
    worker.send({ type: 'exit', code: 0 });
    expect(bridge.hooks.wgServerExited()).toBe(true);
    expect(worker.terminated).toBe(false);
    await closed;
    await Promise.resolve();
    expect(packets).toEqual([[4, 5], null]);
    expect(worker.terminated).toBe(true);
    expect(onExit).toHaveBeenCalledWith(0);
    expect(order).toEqual(['socket handler finished', 'exit']);
    bridge.dispose();
  });

  it('exposes an exited worker even when client disconnect cancels onExit', async () => {
    const worker = new ProtocolWorker();
    const onExit = vi.fn();
    const bridge = createFreecivWorkerBridge({
      createWorker: () => worker as unknown as Worker,
      files: () => ({}),
      maxFilesBytes: 8,
      maxSaveBytes: 8,
      onSave: vi.fn(),
      onError: vi.fn(),
      onExit,
    });
    bridge.hooks.wgStartServer([]);
    await Promise.resolve();
    const port = bridge.hooks.wgPipe.connect(5556)!;
    const closed = new Promise<void>((resolve) => {
      port.onmessage = (event) => {
        if (event.data === null) {
          port.close();
          bridge.hooks.wgStopServer();
          resolve();
        }
      };
    });
    worker.port!.postMessage(null);
    worker.send({ type: 'exit', code: 0 });
    await closed;
    await Promise.resolve();
    expect(bridge.hooks.wgServerExited()).toBe(true);
    expect(bridge.hooks.wgStartServer([])).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
    bridge.dispose();
  });

  it('times out an old drain and still requires a fresh client frame', async () => {
    vi.useFakeTimers();
    try {
      const workers: ProtocolWorker[] = [];
      const onExit = vi.fn();
      const bridge = createFreecivWorkerBridge({
        createWorker: () => {
          const worker = new ProtocolWorker();
          workers.push(worker);
          return worker as unknown as Worker;
        },
        files: () => ({}),
        maxFilesBytes: 8,
        maxSaveBytes: 8,
        onSave: vi.fn(),
        onError: vi.fn(),
        onExit,
      });
      bridge.hooks.wgStartServer([]);
      await Promise.resolve();
      const firstPort = bridge.hooks.wgPipe.connect(5556)!;
      const closed = vi.fn();
      firstPort.onmessage = (event) => {
        if (event.data === null) closed();
      };
      workers[0]!.send({ type: 'exit', code: 0 });
      expect(bridge.hooks.wgStartServer([])).toBe(false);
      vi.advanceTimersByTime(1000);
      vi.runAllTicks();
      await Promise.resolve();
      await Promise.resolve();
      expect(closed).toHaveBeenCalledOnce();
      expect(workers[0]!.terminated).toBe(true);
      expect(workers).toHaveLength(1);
      expect(onExit).toHaveBeenCalledWith(0);
      expect(bridge.hooks.wgServerExited()).toBe(true);
      expect(bridge.hooks.wgStartServer([])).toBe(false);
      bridge.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels a pending exit drain on explicit stop', async () => {
    vi.useFakeTimers();
    try {
      const worker = new ProtocolWorker();
      const onExit = vi.fn();
      const bridge = createFreecivWorkerBridge({
        createWorker: () => worker as unknown as Worker,
        files: () => ({}),
        maxFilesBytes: 8,
        maxSaveBytes: 8,
        onSave: vi.fn(),
        onError: vi.fn(),
        onExit,
      });
      bridge.hooks.wgStartServer([]);
      await Promise.resolve();
      const port = bridge.hooks.wgPipe.connect(5556)!;
      const closed = vi.fn();
      port.onmessage = (event) => {
        if (event.data === null) closed();
      };
      worker.send({ type: 'exit', code: 0 });
      bridge.hooks.wgStopServer();
      expect(worker.terminated).toBe(true);
      expect(closed).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(1000);
      expect(onExit).not.toHaveBeenCalled();
      bridge.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels an exit callback if the timeout close handler stops the bridge', async () => {
    vi.useFakeTimers();
    try {
      const worker = new ProtocolWorker();
      const onExit = vi.fn();
      const bridge = createFreecivWorkerBridge({
        createWorker: () => worker as unknown as Worker,
        files: () => ({}),
        maxFilesBytes: 8,
        maxSaveBytes: 8,
        onSave: vi.fn(),
        onError: vi.fn(),
        onExit,
      });
      bridge.hooks.wgStartServer([]);
      await Promise.resolve();
      const port = bridge.hooks.wgPipe.connect(5556)!;
      port.onmessage = (event) => {
        if (event.data === null) bridge.hooks.wgStopServer();
      };
      worker.send({ type: 'exit', code: 0 });
      vi.advanceTimersByTime(1000);
      vi.runAllTicks();
      expect(worker.terminated).toBe(true);
      expect(onExit).not.toHaveBeenCalled();
      bridge.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
