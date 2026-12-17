// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import type { PlayerSettings } from '@ogm/contracts';
import { installOpenRCT2WorkerGlobals } from './worker-globals.js';
import { createOpenRCT2NativePort, type OpenRCT2NativeEngine } from './native-port.js';

vi.mock('./worker-globals.js', () => ({ installOpenRCT2WorkerGlobals: vi.fn() }));

const unmountData = vi.fn();
const unmountRuntime = vi.fn();
const settings = { volume: 0, mute: true } as PlayerSettings;
const files = [{ path: 'Data/g1.dat', blob: new Blob(['synthetic']) }];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(installOpenRCT2WorkerGlobals).mockReturnValue({
    mountOwnedData: vi.fn(() => ({ dispose: unmountData })),
    mountRuntimeData: vi.fn(() => unmountRuntime),
  } as unknown as ReturnType<typeof installOpenRCT2WorkerGlobals>);
});

function fixture() {
  const engine = {
    FS: { mkdir: vi.fn(), filesystems: { WORKERFS: {} } },
    callMain: vi.fn(),
    pauseMainLoop: vi.fn(),
    resumeMainLoop: vi.fn(),
  } as unknown as OpenRCT2NativeEngine;
  let resolveEngine!: (engine: OpenRCT2NativeEngine) => void;
  const createEngine = vi.fn(
    () =>
      new Promise<OpenRCT2NativeEngine>((resolve) => {
        resolveEngine = resolve;
      }),
  );
  const input = { dispatch: vi.fn(), release: vi.fn(), dispose: vi.fn() };
  const audio = { setVolume: vi.fn(), setPaused: vi.fn(), dispose: vi.fn() };
  const stopFrame = vi.fn();
  const port = createOpenRCT2NativePort({
    canvas: {} as OffscreenCanvas,
    wasmBinary: new Uint8Array([1]),
    runtimeFiles: files,
    createEngine,
    input,
    audio,
    observeFirstFrame: () => stopFrame,
  });
  const controller = new AbortController();
  const start = () =>
    port.start({ files, settings, paused: false, signal: controller.signal, firstFrame: vi.fn(), failed: vi.fn() });
  return {
    port,
    engine,
    createEngine,
    resolveEngine: () => resolveEngine(engine),
    input,
    audio,
    stopFrame,
    controller,
    start,
  };
}

it('releases its providers when startup is already cancelled', async () => {
  const f = fixture();
  f.controller.abort();
  await expect(f.start()).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.input.release).toHaveBeenCalledOnce();
  expect(f.input.dispose).toHaveBeenCalledOnce();
  expect(f.audio.dispose).toHaveBeenCalledOnce();
  expect(f.createEngine).not.toHaveBeenCalled();
});

it('applies a pause requested while the native module is opening', async () => {
  const f = fixture();
  const starting = f.start();
  f.port.setPaused(true);
  f.resolveEngine();
  await starting;
  expect(f.engine.callMain).toHaveBeenCalledWith([]);
  expect(f.engine.pauseMainLoop).toHaveBeenCalledOnce();
  f.port.setPaused(false);
  expect(f.engine.resumeMainLoop).toHaveBeenCalledOnce();
  f.port.dispose();
  expect(unmountRuntime).toHaveBeenCalledOnce();
  expect(unmountData).toHaveBeenCalledOnce();
  expect(f.stopFrame).toHaveBeenCalledOnce();
});

it('stops a pause transition if releasing input disposes the native port', async () => {
  const f = fixture();
  const starting = f.start();
  f.resolveEngine();
  await starting;
  f.audio.setPaused.mockClear();
  f.input.release.mockImplementationOnce(() => f.port.dispose());
  f.port.setPaused(true);
  expect(f.audio.dispose).toHaveBeenCalledOnce();
  expect(f.audio.setPaused).not.toHaveBeenCalled();
});

it('does not resume the native loop if the audio callback disposes the port', async () => {
  const f = fixture();
  const starting = f.start();
  f.resolveEngine();
  await starting;
  f.port.setPaused(true);
  f.audio.setPaused.mockImplementationOnce(() => f.port.dispose());
  f.port.setPaused(false);
  expect(f.engine.resumeMainLoop).not.toHaveBeenCalled();
  expect(f.audio.dispose).toHaveBeenCalledOnce();
});

it('does not mount files or start an engine that resolves after disposal', async () => {
  const f = fixture();
  const starting = f.start();
  f.port.dispose();
  f.resolveEngine();
  await expect(starting).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.engine.FS.mkdir).not.toHaveBeenCalled();
  expect(f.engine.callMain).not.toHaveBeenCalled();
  expect(f.input.dispose).toHaveBeenCalledOnce();
  expect(f.stopFrame).toHaveBeenCalledOnce();
});

it('cleans up a frame observer when cancellation happens during its registration', async () => {
  const controller = new AbortController();
  const stopFrame = vi.fn();
  const createEngine = vi.fn();
  const port = createOpenRCT2NativePort({
    canvas: {} as OffscreenCanvas,
    wasmBinary: new Uint8Array([1]),
    runtimeFiles: files,
    createEngine,
    input: { dispatch: vi.fn(), release: vi.fn(), dispose: vi.fn() },
    observeFirstFrame: () => {
      controller.abort();
      return stopFrame;
    },
  });
  await expect(
    port.start({ files, settings, paused: false, signal: controller.signal, firstFrame: vi.fn(), failed: vi.fn() }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(stopFrame).toHaveBeenCalledOnce();
  expect(createEngine).not.toHaveBeenCalled();
});
