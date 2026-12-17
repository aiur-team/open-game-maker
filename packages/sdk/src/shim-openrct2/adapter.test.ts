// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ActionFrame, GameManifest, PlayerSettings } from '@ogm/contracts';
import type { ShimHostV1 } from '../shim-core/contract.js';
import { openRCT2V1Adapter, type OpenRCT2V1Port } from './adapter.js';

const revision = 'a'.repeat(40);
const files = [{ path: 'Data/g1.dat', blob: new Blob(['owned']) }];
const host = () =>
  ({
    loadProgress: vi.fn(),
    ready: vi.fn(),
    reportError: vi.fn(),
    onInput: vi.fn(() => vi.fn()),
    settings: { onChange: vi.fn(() => vi.fn()) },
  }) as unknown as ShimHostV1<never>;
const port = () => ({
  start: vi.fn<OpenRCT2V1Port['start']>().mockResolvedValue(undefined),
  setPaused: vi.fn(),
  dispatchInput: vi.fn(),
  setVolume: vi.fn(),
  dispose: vi.fn(),
});

describe('OpenRCT2 V1 adapter', () => {
  it('waits for a real frame and host resume, forwarding the host input and settings once', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    runtime.setPaused(true);
    await vi.waitFor(() => expect(engine.start).toHaveBeenCalledOnce());
    const options = engine.start.mock.calls[0]![0];
    expect(options.files).toEqual(files);
    expect(options.paused).toBe(true);
    expect(options.settings.mute).toBe(true);
    options.firstFrame();
    expect(app.ready).not.toHaveBeenCalled();
    runtime.setPaused(false);
    await runtime.startup;
    expect(app.ready).toHaveBeenCalledOnce();
    const frame: ActionFrame = { actions: {}, playerIndex: 0, tick: 0, source: 'keyboard' };
    vi.mocked(app.onInput).mock.calls[0]![0](frame);
    vi.mocked(app.settings.onChange).mock.calls[0]![0]({ volume: 0.5, mute: false } as PlayerSettings);
    runtime.setPaused(true);
    vi.mocked(app.onInput).mock.calls[0]![0](frame);
    expect(engine.dispatchInput).toHaveBeenCalledOnce();
    expect(engine.setVolume).toHaveBeenCalledOnce();
    runtime.dispose();
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(vi.mocked(app.onInput).mock.results[0]!.value).toHaveBeenCalledOnce();
    expect(vi.mocked(app.settings.onChange).mock.results[0]!.value).toHaveBeenCalledOnce();
  });

  it('disposes on invalid configuration or unsupported restore before starting the engine', () => {
    const invalid = port();
    expect(() => openRCT2V1Adapter.boot({ files, sourceRevision: 'bad', port: invalid }, host())).toThrow();
    expect(invalid.dispose).toHaveBeenCalledOnce();
    const engine = port();
    const app = host();
    Object.assign(app, { startupRestore: { kind: 'pending', wait: () => Promise.resolve(undefined) } });
    expect(() => openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app)).toThrow(
      'packed objects',
    );
    expect(engine.start).not.toHaveBeenCalled();
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it('disables saves and clears stale compatibility metadata', () => {
    const engine = port();
    const manifest = {
      saves: true,
      saveSchema: 1,
      migratesFrom: 0,
      importedSave: {},
      importedSaveMigratesFrom: [],
      asyncSaves: true,
    } as unknown as GameManifest;
    const result = openRCT2V1Adapter.configureManifest(manifest, { files, sourceRevision: revision, port: engine });
    expect(result.saves).toBe(false);
    for (const key of ['saveSchema', 'migratesFrom', 'importedSave', 'importedSaveMigratesFrom', 'asyncSaves']) {
      expect(result).not.toHaveProperty(key);
    }
    expect(openRCT2V1Adapter.capabilities.saves).toBe(false);
  });
});

describe('OpenRCT2 worker lifecycle', () => {
  it('forwards pause while the worker is opening and rejects disposal during startup', async () => {
    const engine = port();
    let complete!: () => void;
    engine.start.mockReturnValue(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    await vi.waitFor(() => expect(engine.start).toHaveBeenCalledOnce());
    runtime.setPaused(true);
    expect(engine.setPaused).toHaveBeenLastCalledWith(true);
    engine.start.mock.calls[0]![0].firstFrame();
    complete();
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalledTimes(2));
    expect(app.ready).not.toHaveBeenCalled();
    runtime.dispose();
    await expect(runtime.startup).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('reports ready once when the host re-enters during readiness', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    vi.mocked(app.ready).mockImplementation(() => runtime.setPaused(false));
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    engine.start.mock.calls[0]![0].firstFrame();
    await runtime.startup;
    expect(app.ready).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('waits for resume when the host pauses during its ready callback', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    vi.mocked(app.ready).mockImplementation(() => runtime.setPaused(true));
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    engine.start.mock.calls[0]![0].firstFrame();
    await vi.waitFor(() => expect(app.ready).toHaveBeenCalledOnce());
    let started = false;
    void runtime.startup.then(() => {
      started = true;
    });
    await Promise.resolve();
    expect(started).toBe(false);
    runtime.setPaused(false);
    await runtime.startup;
    expect(app.ready).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('does not apply buffered volume after a synchronous startup failure', async () => {
    const engine = port();
    const app = host();
    let complete!: () => void;
    engine.start.mockReturnValue(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    runtime.setVolume({ volume: 0.5, mute: false } as PlayerSettings);
    await vi.waitFor(() => expect(engine.start).toHaveBeenCalledOnce());
    engine.setPaused.mockImplementationOnce(() => engine.start.mock.calls[0]![0].failed(new Error('failed')));
    complete();
    await expect(runtime.startup).rejects.toThrow('failed');
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(engine.setVolume).not.toHaveBeenCalled();
  });
});

describe('OpenRCT2 readiness and settings', () => {
  it('holds readiness until initial volume reconciliation succeeds', async () => {
    const engine = port();
    const app = host();
    engine.start.mockImplementation(async (options) => {
      options.firstFrame();
    });
    engine.setVolume.mockImplementation(() => {
      throw new Error('volume failed');
    });
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    runtime.setVolume({ volume: 0.5, mute: false } as PlayerSettings);
    await expect(runtime.startup).rejects.toThrow('volume failed');
    expect(app.ready).not.toHaveBeenCalled();
    expect(app.reportError).toHaveBeenCalledWith('startup');
  });

  it('applies a reentrant pause after the active native transition', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    runtime.setPaused(true);
    let nativePaused = true;
    engine.setPaused
      .mockImplementationOnce((value) => {
        runtime.setPaused(true);
        nativePaused = value;
      })
      .mockImplementation((value) => {
        nativePaused = value;
      });
    runtime.setPaused(false);
    expect(nativePaused).toBe(true);
    expect(engine.setPaused).toHaveBeenLastCalledWith(true);
    runtime.dispose();
  });

  it('starts with the host mute and preserves a newer reentrant volume change', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    runtime.setVolume({ volume: 0.4, mute: true } as PlayerSettings);
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    expect(engine.start.mock.calls[0]![0].settings.mute).toBe(true);
    let nativeMuted = true;
    engine.setVolume
      .mockImplementationOnce((settings) => {
        runtime.setVolume({ ...settings, mute: true });
        nativeMuted = settings.mute;
      })
      .mockImplementation((settings) => {
        nativeMuted = settings.mute;
      });
    runtime.setVolume({ volume: 0.7, mute: false } as PlayerSettings);
    expect(nativeMuted).toBe(true);
    runtime.dispose();
  });
});

describe('OpenRCT2 startup reporting', () => {
  it('keeps slow startup alive, then stops progress on disposal', async () => {
    vi.useFakeTimers();
    try {
      const engine = port();
      engine.start.mockReturnValue(new Promise<void>(() => {}));
      const app = host();
      const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
      await Promise.resolve();
      vi.advanceTimersByTime(30_000);
      expect(app.loadProgress).toHaveBeenCalledTimes(4);
      runtime.dispose();
      vi.advanceTimersByTime(20_000);
      expect(app.loadProgress).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a recognized startup allocation failure without leaking details', async () => {
    const engine = port();
    engine.start.mockRejectedValue(new Error('could not allocate wasm memory: private diagnostic'));
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    await expect(runtime.startup).rejects.toThrow();
    expect(app.reportError).toHaveBeenCalledExactlyOnceWith('startup', 'runtime-out-of-memory');
  });
});

describe('OpenRCT2 reentrant port events', () => {
  it('releases input after a pause requested during the native input call', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    engine.start.mock.calls[0]![0].firstFrame();
    await runtime.startup;
    let held = false;
    engine.dispatchInput.mockImplementation(() => {
      runtime.setPaused(true);
      held = true;
    });
    engine.setPaused.mockImplementation((value) => {
      if (value) held = false;
    });
    runtime.dispatchInput({ actions: {}, playerIndex: 0, tick: 0, source: 'keyboard' });
    expect(held).toBe(false);
    runtime.dispose();
  });

  it('applies pause after a volume call that requests it', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    let muted = false;
    engine.setVolume.mockImplementation((settings) => {
      runtime.setPaused(true);
      muted = settings.mute;
    });
    engine.setPaused.mockImplementation((value) => {
      if (value) muted = true;
    });
    runtime.setVolume({ volume: 0.5, mute: false } as PlayerSettings);
    expect(muted).toBe(true);
    runtime.dispose();
  });

  it('settles when pause and volume callbacks echo the current values', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    const settings = { volume: 0.5, mute: false } as PlayerSettings;
    runtime.setVolume(settings);
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    engine.setPaused.mockImplementation(() => runtime.setVolume(settings));
    engine.setVolume.mockImplementation(() => runtime.setPaused(true));
    const before = engine.setPaused.mock.calls.length;
    runtime.setPaused(true);
    expect(engine.setPaused.mock.calls.length).toBe(before + 1);
    runtime.dispose();
  });

  it('delivers reentrant input frames in their original order', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    engine.start.mock.calls[0]![0].firstFrame();
    await runtime.startup;
    let held = true;
    const press: ActionFrame = { actions: { fire: true }, playerIndex: 0, tick: 0, source: 'keyboard' };
    engine.dispatchInput.mockImplementation((frame) => {
      if (frame.actions.fire === false) runtime.dispatchInput(press);
      held = frame.actions.fire === true;
    });
    runtime.dispatchInput({ actions: { fire: false }, playerIndex: 0, tick: 0, source: 'keyboard' });
    expect(held).toBe(true);
    runtime.dispose();
  });

  it('preserves edges when the producer reuses a queued frame object', async () => {
    const engine = port();
    const app = host();
    const runtime = openRCT2V1Adapter.boot({ files, sourceRevision: revision, port: engine }, app);
    await vi.waitFor(() => expect(engine.setPaused).toHaveBeenCalled());
    engine.start.mock.calls[0]![0].firstFrame();
    await runtime.startup;
    const seen: unknown[] = [];
    const shared: ActionFrame = { actions: { fire: true }, playerIndex: 0, tick: 0, source: 'keyboard' };
    engine.dispatchInput.mockImplementation((frame) => {
      seen.push(frame.actions.fire);
      if (seen.length === 1) {
        runtime.dispatchInput(shared);
        shared.actions.fire = false;
        runtime.dispatchInput(shared);
      }
    });
    runtime.dispatchInput({ actions: { fire: false }, playerIndex: 0, tick: 0, source: 'keyboard' });
    expect(seen).toEqual([false, true, false]);
    runtime.dispose();
  });
});
