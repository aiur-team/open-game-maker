import type { Viewport } from '@ogm/contracts';
import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';

import type { ShimHostV1 } from '../shim-core/contract.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { freecivV1Adapter } from './index.js';

type ClientModule = {
  wgSize?: [number, number];
  wgStartServer(args: string[]): boolean;
  wgPipe: { connect(port: number): MessagePort | null };
  FS: { mkdirTree(path: string): void; writeFile(path: string, bytes: Uint8Array): void };
  callMain(args: string[]): number | void;
  onRuntimeInitialized(): void;
  onAbort(reason: unknown): void;
};
class FakeWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  send(data: unknown) {
    this.onmessage?.(new MessageEvent('message', { data }));
  }
}
const frames: JSDOM[] = [];
afterEach(() => {
  for (const frame of frames.splice(0)) frame.window.close();
  vi.useRealTimers();
});
const viewport: Viewport = {
  w: 800,
  h: 600,
  dpr: 1,
  orientation: 'landscape',
  safe: { top: 0, right: 0, bottom: 0, left: 0 },
};

function fixture(restore?: Uint8Array) {
  const frame = new JSDOM('<!doctype html><canvas></canvas>', { url: 'https://game.example.test/index.html' });
  frames.push(frame);
  const page = frame.window as typeof frame.window & { Module?: ClientModule };
  const canvas = page.document.querySelector('canvas')!;
  const worker = new FakeWorker();
  const onSave = vi.fn();
  const onError = vi.fn();
  const channel = {
    port1: { close: vi.fn(), dispatchEvent: vi.fn() },
    port2: { close: vi.fn() },
  } as unknown as MessageChannel;
  let rendered!: () => void;
  let resize!: (view: Viewport) => void;
  const stopObserving = vi.fn();
  const stopViewport = vi.fn();
  const port = {
    observeFirstFrame: vi.fn((callback: () => void) => {
      rendered = callback;
      return stopObserving;
    }),
    setPaused: vi.fn(),
    dispose: vi.fn(),
  };
  const host: ShimHostV1<never> = {
    capabilities: new Set(),
    viewport: {
      current: () => viewport,
      onChange: (callback) => {
        resize = callback;
        return stopViewport;
      },
    },
    settings: { onChange: () => () => undefined },
    onInput: () => () => undefined,
    loadProgress: vi.fn(),
    ready: vi.fn(),
    reportError: vi.fn(),
  };
  const client = {
    canvas,
    clientScriptUrl: './freeciv-sdl2.js',
    files: { '/data/game.ruleset': new Uint8Array([1, 2]) },
    ...(restore ? { restore } : {}),
    createWorker: () => worker as unknown as Worker,
    createChannel: () => channel,
    maxFilesBytes: 16,
    maxSaveBytes: 8,
    onError,
    onSave,
    timeoutMs: 1000,
  };
  const config = { client, port };
  return {
    page,
    host,
    config,
    port,
    worker,
    channel,
    onSave,
    onError,
    stopObserving,
    stopViewport,
    render: () => rendered(),
    resize: (view: Viewport) => resize(view),
    module: () => page.Module!,
  };
}

function initialize(f: ReturnType<typeof fixture>, startServer: boolean) {
  const client = f.module();
  client.FS = { mkdirTree: vi.fn(), writeFile: vi.fn() };
  client.callMain = vi.fn((args) => {
    if (startServer) expect(client.wgStartServer(args)).toBe(true);
  });
  client.onRuntimeInitialized();
  return client;
}

it('waits for a rendered frame after restore and preserves separate saved and snapshot messages', async () => {
  const f = fixture(new Uint8Array([3, 4]));
  const running = freecivV1Adapter.boot(f.config, f.host);
  const client = initialize(f, true);
  expect(client.wgSize).toEqual([800, 600]);
  f.resize({ ...viewport, w: 320, h: 180 });
  expect(client.wgSize).toEqual([320, 180]);
  f.worker.send({ type: 'listening', port: 5556 });
  expect(client.wgPipe.connect(5556)).toBe(f.channel.port1);
  await Promise.resolve();
  expect(f.host.ready).not.toHaveBeenCalled();
  f.render();
  await running.startup;
  expect(f.host.ready).toHaveBeenCalledOnce();
  expect(client.callMain).toHaveBeenCalledExactlyOnceWith(['--file', '/wg/resume.sav.gz']);
  expect(running.requestSnapshot()).toBe(true);
  f.worker.send({ type: 'snapshotted' });
  expect(f.onSave).not.toHaveBeenCalled();
  f.worker.send({ type: 'saved', bytes: new Uint8Array([6, 7]) });
  expect(f.onSave).toHaveBeenCalledExactlyOnceWith(new Uint8Array([6, 7]));
  running.setPaused(true);
  expect(f.port.setPaused).toHaveBeenCalledWith(true);
  running.dispose();
  running.dispose();
  expect(f.worker.terminate).toHaveBeenCalledOnce();
  expect(f.stopObserving).toHaveBeenCalledOnce();
  expect(f.stopViewport).toHaveBeenCalledOnce();
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('preserves the client receiver and keeps running after an invalid save', async () => {
  const f = fixture();
  let correctReceiver = false;
  const client = {
    ...f.config.client,
    onError() {
      correctReceiver = this === client;
    },
  };
  const running = freecivV1Adapter.boot({ ...f.config, client }, f.host);
  initialize(f, true);
  f.render();
  await running.startup;
  f.worker.send({ type: 'saved', bytes: new Uint8Array(9) });
  expect(correctReceiver).toBe(true);
  expect(f.port.dispose).not.toHaveBeenCalled();
  running.dispose();
});

it('keeps startup paused when the native resume synchronously requests a new pause', async () => {
  const f = fixture();
  const running = freecivV1Adapter.boot(f.config, f.host);
  running.setPaused(true);
  const client = initialize(f, false);
  f.render();
  let reentered = false;
  let nativePaused = true;
  f.port.setPaused.mockImplementation((value) => {
    if (!value && !reentered) {
      reentered = true;
      running.setPaused(true);
    }
    nativePaused = value;
  });
  running.setPaused(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(nativePaused).toBe(true);
  expect(client.callMain).not.toHaveBeenCalled();
  expect(f.host.ready).not.toHaveBeenCalled();
  running.setPaused(false);
  await running.startup;
  expect(client.callMain).toHaveBeenCalledOnce();
  running.dispose();
});

it('waits for a reentrant native resume before invoking the client', async () => {
  const f = fixture();
  const running = freecivV1Adapter.boot(f.config, f.host);
  running.setPaused(true);
  const client = initialize(f, false);
  f.render();
  let nativePaused = true;
  let reentered = false;
  client.callMain = vi.fn(() => expect(nativePaused).toBe(false));
  f.port.setPaused.mockImplementation((value) => {
    if (value && !reentered) {
      reentered = true;
      running.setPaused(false);
    }
    nativePaused = value;
  });
  running.setPaused(true);
  await running.startup;
  expect(client.callMain).toHaveBeenCalledOnce();
  running.dispose();
});

it('refuses a V1 host restore when save capture is unsupported', async () => {
  const f = fixture();
  const host: ShimHostV1<never> = {
    ...f.host,
    startupRestore: { kind: 'pending', wait: async () => undefined },
  };
  const running = freecivV1Adapter.boot(f.config, host);
  await expect(running.startup).rejects.toThrow('save');
  expect(f.page.document.querySelector('script')).toBeNull();
  expect(f.host.ready).not.toHaveBeenCalled();
});

it('disposes the frame and reports a startup failure when the client aborts', async () => {
  const f = fixture();
  const running = freecivV1Adapter.boot(f.config, f.host);
  f.module().onAbort('native abort');
  await expect(running.startup).rejects.toThrow();
  expect(f.port.dispose).toHaveBeenCalledOnce();
  expect(f.host.ready).not.toHaveBeenCalled();
  expect(f.host.reportError).toHaveBeenCalledWith('startup');
});

it('cancels startup and ignores a late frame after disposal', async () => {
  const f = fixture();
  const running = freecivV1Adapter.boot(f.config, f.host);
  running.dispose();
  await expect(running.startup).rejects.toMatchObject({ name: 'AbortError' });
  f.render();
  expect(f.host.ready).not.toHaveBeenCalled();
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('reports an invalid save without disposing the active frame', async () => {
  const f = fixture();
  const running = freecivV1Adapter.boot(f.config, f.host);
  const client = initialize(f, false);
  f.render();
  await running.startup;
  expect(client.wgStartServer([])).toBe(true);
  f.worker.send({ type: 'saved', bytes: new Uint8Array(9) });
  expect(f.onError).toHaveBeenCalledOnce();
  expect(f.host.reportError).not.toHaveBeenCalled();
  expect(f.port.dispose).not.toHaveBeenCalled();
  expect(f.worker.terminate).not.toHaveBeenCalled();
  running.dispose();
});

it('fails if the client starts without a visible frame before the deadline', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.config.client.timeoutMs = 10;
  const running = freecivV1Adapter.boot(f.config, f.host);
  const rejected = expect(running.startup).rejects.toThrow('first frame timed out');
  initialize(f, false);
  await vi.advanceTimersByTimeAsync(10);
  await rejected;
  expect(f.port.dispose).toHaveBeenCalledOnce();
  expect(f.host.ready).not.toHaveBeenCalled();
});

it('reports a worker crash and disposes the live frame', async () => {
  const f = fixture();
  const running = freecivV1Adapter.boot(f.config, f.host);
  const client = initialize(f, false);
  f.render();
  await running.startup;
  expect(client.wgStartServer([])).toBe(true);
  f.worker.onerror?.({ preventDefault() {}, error: new Error('worker crashed') } as ErrorEvent);
  expect(f.host.reportError).toHaveBeenCalledWith('runtime');
  expect(f.port.dispose).toHaveBeenCalledOnce();
  expect(f.worker.terminate).toHaveBeenCalledOnce();
});

it('reports a nonzero worker exit and disposes the live frame', async () => {
  const f = fixture();
  const onExit = vi.fn();
  const running = freecivV1Adapter.boot({ ...f.config, client: { ...f.config.client, onExit } }, f.host);
  const client = initialize(f, false);
  f.render();
  await running.startup;
  expect(client.wgStartServer([])).toBe(true);
  f.worker.send({ type: 'exit', code: 1 });
  await Promise.resolve();
  expect(onExit).toHaveBeenCalledWith(1);
  expect(f.host.reportError).toHaveBeenCalledWith('runtime');
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('observes the client rejection after synchronous script attachment failure', async () => {
  const f = fixture();
  vi.spyOn(f.page.document.head, 'append').mockImplementation(() => {
    throw new Error('append failed');
  });
  const running = freecivV1Adapter.boot(f.config, f.host);
  await expect(running.startup).rejects.toThrow('could not be attached');
  expect(f.port.dispose).toHaveBeenCalledOnce();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

it('does not consume the first-frame deadline while host-paused', async () => {
  vi.useFakeTimers();
  const f = fixture();
  let portPaused = false;
  f.port.setPaused.mockImplementation((value: boolean) => {
    portPaused = value;
  });
  f.config.client.timeoutMs = 10;
  const running = freecivV1Adapter.boot(f.config, f.host);
  void running.startup.catch(() => undefined);
  running.setPaused(true);
  const client = initialize(f, false);
  vi.mocked(client.callMain).mockImplementation(() => {
    expect(portPaused).toBe(false);
  });
  expect(client.callMain).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30);
  expect(f.port.dispose).not.toHaveBeenCalled();
  running.setPaused(false);
  expect(client.callMain).toHaveBeenCalledOnce();
  f.render();
  await running.startup;
  running.dispose();
});

it('normalizes fractional host viewport sizes without terminating the frame', async () => {
  const f = fixture();
  const host: ShimHostV1<never> = {
    ...f.host,
    viewport: { ...f.host.viewport, current: () => ({ ...viewport, w: 640.5, h: 480 }) },
  };
  const running = freecivV1Adapter.boot(f.config, host);
  const client = initialize(f, false);
  expect(client.wgSize).toEqual([641, 480]);
  f.resize({ ...viewport, w: 320.4, h: 180.7 });
  expect(client.wgSize).toEqual([320, 181]);
  f.render();
  await running.startup;
  expect(f.port.dispose).not.toHaveBeenCalled();
  running.dispose();
});

it('does not advertise hosted saves in a V1 manifest that cannot restore them', () => {
  const { manifest } = createCounterGame().module;
  const configured = freecivV1Adapter.configureManifest({ ...manifest, saves: true, saveSchema: 1 });
  expect(configured.saves).toBe(false);
  expect(configured.manualSaveSlots).toBe(false);
  expect(configured.saveSchema).toBeUndefined();
});

it('defers first-frame readiness while the host is paused', async () => {
  const f = fixture();
  const running = freecivV1Adapter.boot(f.config, f.host);
  initialize(f, false);
  await Promise.resolve();
  running.setPaused(true);
  f.render();
  expect(f.host.ready).not.toHaveBeenCalled();
  running.setPaused(false);
  await running.startup;
  expect(f.host.ready).toHaveBeenCalledOnce();
  running.dispose();
});
