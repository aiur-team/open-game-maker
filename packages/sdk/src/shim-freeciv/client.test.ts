import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mountFreecivClient } from './client.js';

type MountOptions = Parameters<typeof mountFreecivClient>[0];

type ClientModule = {
  canvas: HTMLCanvasElement;
  noInitialRun: boolean;
  wgSize?: [number, number];
  wgStartServer(args: string[]): boolean;
  wgStopServer(): void;
  wgServerExited(): boolean;
  wgPipe: { connect(port: number): MessagePort | null };
  onRuntimeInitialized(): void;
  onAbort(reason: unknown): void;
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, bytes: Uint8Array): void;
  };
  callMain(args: string[]): number | void;
};

class FakeWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  send(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }
}

const frames: JSDOM[] = [];
const mounts: ReturnType<typeof mountFreecivClient>[] = [];

afterEach(() => {
  for (const mount of mounts.splice(0)) mount.dispose();
  for (const frame of frames.splice(0)) frame.window.close();
  vi.useRealTimers();
});

function fixture() {
  const frame = new JSDOM('<!doctype html><canvas></canvas>', { url: 'https://game.example.test/build/index.html' });
  frames.push(frame);
  const window = frame.window as typeof frame.window & { Module?: ClientModule };
  const canvas = window.document.querySelector('canvas')!;
  const files = { '/data/ruleset/game.ruleset': new Uint8Array([1, 2]) };
  const worker = new FakeWorker();
  const onError = vi.fn();
  const onSave = vi.fn();
  const createWorker = vi.fn(() => worker as unknown as Worker);
  const channel = {
    port1: { close: vi.fn(), dispatchEvent: vi.fn() },
    port2: { close: vi.fn() },
  } as unknown as MessageChannel;
  const createChannel = () => channel;
  const options = { canvas, files, createWorker, createChannel, maxFilesBytes: 8, maxSaveBytes: 4, onError, onSave };

  function mount(overrides: Partial<MountOptions> = {}) {
    const mounted = mountFreecivClient({ ...options, clientScriptUrl: './freeciv-sdl2.js', ...overrides });
    void mounted.started.catch(() => undefined);
    mounts.push(mounted);
    return mounted;
  }

  function getModule(): ClientModule | undefined {
    return window.Module;
  }

  function getScript(): HTMLScriptElement | null {
    return window.document.querySelector('script');
  }

  function installEngine(client: ClientModule, startServer = false) {
    const writeFile = vi.fn();
    const mkdirTree = vi.fn();
    const callMain = vi.fn((args: string[]) => {
      if (startServer) expect(client.wgStartServer(args)).toBe(true);
    });
    client.FS = { mkdirTree, writeFile };
    client.callMain = callMain;
    return { mkdirTree, writeFile, callMain };
  }

  return {
    window,
    canvas,
    files,
    worker,
    channel,
    onError,
    onSave,
    createWorker,
    mount,
    getModule,
    getScript,
    installEngine,
  };
}

describe('Freeciv browser client bootstrap', () => {
  it('waits for runtime initialization and passes copied, matching data and restore to both file systems', async () => {
    const harness = fixture();
    const restore = new Uint8Array([3, 4]);
    const session = harness.mount({ restore });
    const client = harness.getModule()!;
    const script = harness.getScript()!;
    const engine = harness.installEngine(client, true);
    const started = vi.fn();
    void session.started.then(started, () => undefined);

    expect(client.canvas).toBe(harness.canvas);
    expect(harness.window.document.querySelector('#canvas')).toBe(harness.canvas);
    expect(client.noInitialRun).toBe(true);
    expect(script.src).toBe('https://game.example.test/build/freeciv-sdl2.js');
    expect(script.type).not.toBe('module');
    script.dispatchEvent(new harness.window.Event('load'));
    await Promise.resolve();
    expect(started).not.toHaveBeenCalled();
    expect(engine.callMain).not.toHaveBeenCalled();
    harness.files['/data/ruleset/game.ruleset'].fill(9);
    restore.fill(9);

    client.onRuntimeInitialized();
    await Promise.resolve();
    expect(started).not.toHaveBeenCalled();
    expect(client.wgPipe.connect(5556)).toBeNull();
    expect(session.requestSnapshot()).toBe(false);
    expect(harness.worker.postMessage).toHaveBeenCalledTimes(1);
    harness.worker.send({ type: 'listening', port: 5556 });
    await Promise.resolve();
    expect(started).not.toHaveBeenCalled();
    expect(session.requestSnapshot()).toBe(false);
    expect(client.wgPipe.connect(5556)).toBe(harness.channel.port1);
    await session.started;
    expect(started).toHaveBeenCalledOnce();
    expect(engine.mkdirTree.mock.calls).toEqual(expect.arrayContaining([['/data/ruleset'], ['/wg']]));
    expect(engine.writeFile.mock.calls).toEqual(
      expect.arrayContaining([
        ['/data/ruleset/game.ruleset', new Uint8Array([1, 2])],
        ['/wg/resume.sav.gz', new Uint8Array([3, 4])],
      ]),
    );
    expect(engine.callMain).toHaveBeenCalledExactlyOnceWith(['--file', '/wg/resume.sav.gz']);
    expect(harness.worker.postMessage.mock.calls[0]?.[0]).toEqual({
      type: 'start',
      args: ['--file', '/wg/resume.sav.gz'],
      files: { '/data/ruleset/game.ruleset': new Uint8Array([1, 2]), '/wg/resume.sav.gz': new Uint8Array([3, 4]) },
    });
    expect(session.requestSnapshot()).toBe(true);
    expect(harness.worker.postMessage).toHaveBeenLastCalledWith({ type: 'snapshot' });
    client.onRuntimeInitialized();
    expect(engine.callMain).toHaveBeenCalledOnce();
  });

  it('starts toward the menu without a restore, updates the viewport and forwards bounded saves after launch', async () => {
    const harness = fixture();
    const session = harness.mount();
    const client = harness.getModule()!;
    const engine = harness.installEngine(client);
    session.resize(800, 600);
    session.resize(0, 600);
    expect(client.wgSize).toEqual([800, 600]);
    expect(session.requestSnapshot()).toBe(false);

    client.onRuntimeInitialized();
    await session.started;
    expect(engine.callMain).toHaveBeenCalledExactlyOnceWith([]);
    expect(client.wgStartServer([])).toBe(true);
    expect(session.requestSnapshot()).toBe(false);
    expect(harness.worker.postMessage).toHaveBeenCalledTimes(1);
    harness.worker.send({ type: 'listening', port: 5556 });
    expect(client.wgPipe.connect(5556)).toBe(harness.channel.port1);
    expect(session.requestSnapshot()).toBe(true);
    expect(harness.worker.postMessage).toHaveBeenLastCalledWith({ type: 'snapshot' });
    harness.worker.send({ type: 'snapshotted' });
    expect(harness.onSave).not.toHaveBeenCalled();
    const bytes = new Uint8Array([6, 7]);
    harness.worker.send({ type: 'saved', bytes });
    bytes.fill(0);
    expect(harness.onSave).toHaveBeenCalledExactlyOnceWith(new Uint8Array([6, 7]));

    session.dispose();
    session.dispose();
    expect(harness.worker.terminate).toHaveBeenCalledOnce();
    expect(harness.getScript()).toBeNull();
    expect(session.requestSnapshot()).toBe(false);
    expect(client.wgStartServer([])).toBe(false);
    expect(() => harness.mount()).toThrow();
  });

  it.each<Partial<MountOptions>>([
    { files: { 'data/ruleset': new Uint8Array([1]) } },
    { files: { '/data/../etc/options': new Uint8Array([1]) } },
    { files: { '/wg/resume.sav.gz': new Uint8Array([1]) } },
    { restore: new Uint8Array(5) },
    { restore: new Uint8Array(4), maxFilesBytes: 5 },
    { clientScriptUrl: 'https://elsewhere.example.test/freeciv-sdl2.js' },
  ])('rejects unsafe or out-of-budget startup inputs before writing to the frame', (overrides) => {
    const harness = fixture();
    expect(() => harness.mount(overrides)).toThrow();
    expect(harness.getModule()).toBeUndefined();
    expect(harness.getScript()).toBeNull();
    expect(harness.createWorker).not.toHaveBeenCalled();
  });

  it('preserves a pre-existing Emscripten Module', () => {
    const harness = fixture();
    const previous = {} as ClientModule;
    harness.window.Module = previous;
    expect(() => harness.mount()).toThrow();
    expect(harness.getModule()).toBe(previous);
    expect(harness.getScript()).toBeNull();
  });

  it('rejects a conflicting SDL canvas selector before loading the script', () => {
    const harness = fixture();
    const other = harness.window.document.createElement('canvas');
    other.id = 'canvas';
    harness.canvas.before(other);

    expect(() => harness.mount()).toThrow(/#canvas/);
    expect(harness.window.document.querySelector('#canvas')).toBe(other);
    expect(harness.canvas.id).toBe('');
    expect(harness.getModule()).toBeUndefined();
    expect(harness.getScript()).toBeNull();
  });

  it('rejects a canvas outside the game document tree', () => {
    const harness = fixture();
    harness.canvas.remove();

    expect(() => harness.mount()).toThrow(/game document/);
    expect(harness.getModule()).toBeUndefined();
    expect(harness.getScript()).toBeNull();
  });

  it('reports a nonzero native startup status as a failure', async () => {
    const harness = fixture();
    const session = harness.mount();
    const client = harness.getModule()!;
    harness.installEngine(client);
    client.callMain = () => 1;

    client.onRuntimeInitialized();

    await expect(session.started).rejects.toThrow('Freeciv client startup failed');
    expect(harness.onError).toHaveBeenCalledOnce();
    expect(harness.getScript()).toBeNull();
  });

  it('observes the native client stopping the worker even without an exit callback', async () => {
    const harness = fixture();
    const onExit = vi.fn();
    const session = harness.mount({ onExit });
    const client = harness.getModule()!;
    harness.installEngine(client);
    client.onRuntimeInitialized();
    await session.started;

    expect(session.serverExited()).toBe(false);
    expect(client.wgStartServer([])).toBe(true);
    expect(session.serverExited()).toBe(false);
    client.wgStopServer();
    expect(session.serverExited()).toBe(true);
    expect(onExit).not.toHaveBeenCalled();
  });

  it('ignores late initialization after pending startup is disposed', async () => {
    const harness = fixture();
    const session = harness.mount();
    const client = harness.getModule()!;
    const engine = harness.installEngine(client);
    const initialize = client.onRuntimeInitialized;
    session.dispose();
    await expect(session.started).rejects.toThrow();
    initialize.call(client);
    expect(engine.writeFile).not.toHaveBeenCalled();
    expect(engine.callMain).not.toHaveBeenCalled();
    expect(client.wgStartServer([])).toBe(false);
    expect(harness.getScript()).toBeNull();
  });

  it('stops a worker created before native main throws', async () => {
    const harness = fixture();
    const session = harness.mount();
    const client = harness.getModule()!;
    const engine = harness.installEngine(client);
    const failure = new Error('native startup failed');
    engine.callMain.mockImplementation(() => {
      expect(client.wgStartServer([])).toBe(true);
      throw failure;
    });

    client.onRuntimeInitialized();
    await expect(session.started).rejects.toMatchObject({ cause: failure });
    expect(harness.worker.terminate).toHaveBeenCalledOnce();
    expect(harness.getScript()).toBeNull();
    expect(harness.onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cause: failure }));
  });

  it('rejects a restore when worker construction fails and native main yields', async () => {
    const harness = fixture();
    harness.createWorker.mockImplementation(() => {
      throw new Error('worker could not be created');
    });
    const session = harness.mount({ restore: new Uint8Array([3]) });
    const client = harness.getModule()!;
    const engine = harness.installEngine(client);
    engine.callMain.mockImplementation((args) => {
      expect(client.wgStartServer(args)).toBe(false);
      return 0;
    });

    client.onRuntimeInitialized();

    await expect(session.started).rejects.toThrow('Freeciv client startup failed');
    expect(harness.onError).toHaveBeenCalledOnce();
    expect(harness.getScript()).toBeNull();
  });

  it.each(['worker error', 'worker exit', 'native stop', 'timeout'] as const)(
    'rejects a restore on %s before the first server connection',
    async (cause) => {
      const harness = fixture();
      vi.useFakeTimers();
      const session = harness.mount({ restore: new Uint8Array([3]), timeoutMs: 50 });
      const client = harness.getModule()!;
      harness.installEngine(client, true);
      client.onRuntimeInitialized();

      if (cause === 'worker error') harness.worker.onerror?.(new harness.window.ErrorEvent('error'));
      else if (cause === 'worker exit') harness.worker.send({ type: 'exit', code: 1 });
      else if (cause === 'native stop') client.wgStopServer();
      else await vi.advanceTimersByTimeAsync(50);

      await expect(session.started).rejects.toThrow();
      expect(harness.onError).toHaveBeenCalledOnce();
      expect(harness.worker.terminate).toHaveBeenCalledOnce();
      expect(harness.getScript()).toBeNull();
    },
  );

  it('clears the startup timeout after native main succeeds', async () => {
    const harness = fixture();
    vi.useFakeTimers();
    const session = harness.mount({ timeoutMs: 50 });
    const client = harness.getModule()!;
    harness.installEngine(client, true);

    client.onRuntimeInitialized();
    await session.started;
    await vi.advanceTimersByTimeAsync(100);
    expect(harness.onError).not.toHaveBeenCalled();
    expect(harness.worker.terminate).not.toHaveBeenCalled();
    expect(session.serverExited()).toBe(false);
  });

  it.each(['script error', 'abort', 'timeout'] as const)('fails and tears down startup on %s', async (cause) => {
    const harness = fixture();
    vi.useFakeTimers();
    const session = harness.mount({ timeoutMs: 50 });
    const client = harness.getModule()!;
    const engine = harness.installEngine(client);
    const initialize = client.onRuntimeInitialized;

    if (cause === 'script error') harness.getScript()!.dispatchEvent(new harness.window.Event('error'));
    else if (cause === 'abort') client.onAbort('runtime failed');
    else await vi.advanceTimersByTimeAsync(50);

    await expect(session.started).rejects.toThrow();
    expect(harness.onError).toHaveBeenCalledOnce();
    expect(harness.getScript()).toBeNull();
    initialize.call(client);
    expect(engine.callMain).not.toHaveBeenCalled();
    expect(client.wgStartServer([])).toBe(false);
  });
});
