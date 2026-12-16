// @vitest-environment node
import { expect, it, vi } from 'vitest';
import type { ShimHostV1 } from '../shim-core/contract.js';
import { openRCT2V1Adapter } from './adapter.js';
import type { OpenRCT2V1Port } from './adapter.js';
import { createOpenRCT2WorkerPort } from './worker-port.js';
import { connectOpenRCT2Worker } from './worker-protocol.js';

it('forwards worker messages and reports readiness only from the native port', async () => {
  const endpoint = Object.assign(new EventTarget(), { postMessage: vi.fn() });
  const native = {
    start: vi.fn<OpenRCT2V1Port['start']>().mockResolvedValue(undefined),
    setPaused: vi.fn(),
    setVolume: vi.fn(),
    dispatchInput: vi.fn(),
    dispose: vi.fn(),
  };
  const createPort = vi.fn(() => native);
  const disconnect = connectOpenRCT2Worker(endpoint, createPort);
  const canvas = {} as OffscreenCanvas;
  const files = [{ path: 'Data/g1.dat', blob: new Blob(['private']) }];
  const settings = { mute: true, volume: 0 };
  const send = (data: unknown) => endpoint.dispatchEvent(new MessageEvent('message', { data }));
  send({ type: 'start', canvas, files, paused: false, settings });
  expect(createPort).toHaveBeenCalledWith(canvas);
  await vi.waitFor(() => expect(endpoint.postMessage).toHaveBeenCalledWith({ type: 'started' }));
  expect(endpoint.postMessage).not.toHaveBeenCalledWith({ type: 'first-frame' });
  native.start.mock.calls[0]![0].firstFrame();
  expect(endpoint.postMessage).toHaveBeenCalledWith({ type: 'first-frame' });
  send({ type: 'pause', paused: true });
  send({ type: 'settings', settings });
  send({ type: 'input', frame: { playerIndex: 0, actions: { move: true } } });
  expect(native.setPaused).toHaveBeenCalledWith(true);
  expect(native.setVolume).toHaveBeenCalledWith(settings);
  expect(native.dispatchInput).toHaveBeenCalledOnce();
  send({ type: 'dispose' });
  expect(native.dispose).toHaveBeenCalledOnce();
  expect(endpoint.postMessage).toHaveBeenLastCalledWith({ type: 'disposed' });
  send({ type: 'input', frame: { playerIndex: 0, actions: { move: false } } });
  expect(native.dispatchInput).toHaveBeenCalledOnce();
  disconnect();
  expect(native.dispose).toHaveBeenCalledOnce();
});

it('carries the V1 lifecycle across an actual message channel', async () => {
  const channel = new MessageChannel();
  const canvasChannel = new MessageChannel();
  let nativeCanvas: MessagePort | undefined;
  const native = {
    start: vi.fn<OpenRCT2V1Port['start']>().mockResolvedValue(undefined),
    setPaused: vi.fn(),
    setVolume: vi.fn(),
    dispatchInput: vi.fn(),
    dispose: vi.fn(),
  };
  const disconnect = connectOpenRCT2Worker(channel.port1, (canvas) => {
    nativeCanvas = canvas as unknown as MessagePort;
    return native;
  });
  const worker = {
    get onmessage() {
      return channel.port2.onmessage;
    },
    set onmessage(value) {
      channel.port2.onmessage = value;
    },
    get onmessageerror() {
      return channel.port2.onmessageerror;
    },
    set onmessageerror(value) {
      channel.port2.onmessageerror = value;
    },
    onerror: null,
    postMessage: (message: unknown, transfer?: Transferable[]) => channel.port2.postMessage(message, transfer ?? []),
    terminate: () => {
      disconnect();
      channel.port2.close();
    },
  } as Worker;
  const port = createOpenRCT2WorkerPort({
    createWorker: () => worker,
    canvas: canvasChannel.port1 as unknown as OffscreenCanvas,
  });
  const host = {
    ready: vi.fn(),
    loadProgress: vi.fn(),
    onInput: () => () => {},
    settings: { onChange: () => () => {} },
  } as unknown as ShimHostV1<never>;
  const runtime = openRCT2V1Adapter.boot(
    {
      sourceRevision: 'a'.repeat(40),
      files: [{ path: 'Data/g1.dat', blob: new Blob(['private']) }],
      port,
    },
    host,
  );
  try {
    await vi.waitFor(() => expect(native.start).toHaveBeenCalledOnce());
    expect(host.ready).not.toHaveBeenCalled();
    native.start.mock.calls[0]![0].firstFrame();
    await runtime.startup;
    expect(host.ready).toHaveBeenCalledOnce();
    runtime.setPaused(true);
    await vi.waitFor(() => expect(native.setPaused).toHaveBeenLastCalledWith(true));
  } finally {
    runtime.dispose();
    channel.port1.close();
    canvasChannel.port2.close();
    nativeCanvas?.close();
  }
});

it.each([
  ['could not allocate wasm memory: private data', 'out of memory'],
  ['unexpected private data', 'OpenRCT2 worker failed'],
])('reports a sanitized worker startup failure: %s', async (diagnostic, expected) => {
  const channel = new MessageChannel();
  const canvasChannel = new MessageChannel();
  let nativeCanvas: MessagePort | undefined;
  const disconnect = connectOpenRCT2Worker(channel.port1, (canvas) => {
    nativeCanvas = canvas as unknown as MessagePort;
    return {
      start: () => Promise.reject(new Error(diagnostic)),
      setPaused() {},
      setVolume() {},
      dispatchInput() {},
      dispose() {},
    };
  });
  const worker = {
    get onmessage() {
      return channel.port2.onmessage;
    },
    set onmessage(value) {
      channel.port2.onmessage = value;
    },
    get onmessageerror() {
      return channel.port2.onmessageerror;
    },
    set onmessageerror(value) {
      channel.port2.onmessageerror = value;
    },
    onerror: null,
    postMessage: (message: unknown, transfer?: Transferable[]) => channel.port2.postMessage(message, transfer ?? []),
    terminate: () => channel.port2.close(),
  } as Worker;
  const failed = vi.fn();
  const port = createOpenRCT2WorkerPort({
    createWorker: () => worker,
    canvas: canvasChannel.port1 as unknown as OffscreenCanvas,
  });
  try {
    await expect(
      port.start({
        files: [{ path: 'Data/g1.dat', blob: new Blob(['private']) }],
        paused: false,
        settings: { mute: true, volume: 0 } as never,
        signal: new AbortController().signal,
        firstFrame: vi.fn(),
        failed,
      }),
    ).rejects.toThrow(expected);
    expect(failed).toHaveBeenCalledOnce();
    expect(String(failed.mock.calls[0]![0])).not.toContain('private data');
  } finally {
    port.dispose();
    disconnect();
    channel.port1.close();
    channel.port2.close();
    canvasChannel.port2.close();
    nativeCanvas?.close();
  }
});
