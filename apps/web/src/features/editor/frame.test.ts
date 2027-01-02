import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReplayRecorder, type GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest, SaveData, SceneHead } from '@ogm/contracts/browser';

import { mountGameFrame } from './frame';
import { setMuted, setVolume } from '../../lib/sound/context';

const manifest = {
  id: 'cellar',
  title: 'Goblin Cellar',
  inputs: { actions: {} },
} as GameManifest;

afterEach(() => {
  document.body.replaceChildren();
  localStorage.removeItem('ogm.hostAudio');
  vi.useRealTimers();
});

describe('game frame adapter', () => {
  it('opts game previews into the parent document’s isolation policy', () => {
    vi.stubGlobal('crossOriginIsolated', true);
    const create = vi.fn(() => ({
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    }));
    try {
      const controller = mountGameFrame({
        container: document.createElement('div'),
        gamesOrigin: 'http://127.0.0.1:10001',
        gameId: 'game',
        buildId: 'build',
        mode: 'play',
        build: 'test',
        design: { rev: 1, doc: {} as DesignDoc },
        create,
      });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ wasmThreads: true }));
      controller.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps a timed-out continuation stopped and retryable', async () => {
    vi.useFakeTimers();
    let options: GameFrameOptions | undefined;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: () => new Promise(() => {}),
      failStartupOnRestoreError: true,
    });
    const progress = { t: 'load.progress', payload: { phase: 'ready', loaded: 1, total: 4, cachedBytes: 0 } } as const;
    options?.onLoad?.(progress);
    options?.onReady?.({ ...manifest, saves: true }, [], true);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(controller.state()).toMatchObject({
      bridgeState: 'error',
      errorCode: 'startup-restore-failed',
      startupSaveError: true,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    options?.onLoad?.(progress);
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'startup-restore-failed' });
    expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
    controller.dispose();
  });

  it('keeps a failed continuation restore stopped and retryable', async () => {
    let options: GameFrameOptions | undefined;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: async () => {
        throw new Error('restore unavailable');
      },
      failStartupOnRestoreError: true,
    });
    options?.onReady?.({ ...manifest, saves: true }, [], true);
    await vi.waitFor(() => expect(controller.state()).toMatchObject({ bridgeState: 'error', startupSaveError: true }));
    controller.resume();
    expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
    controller.dispose();
  });

  it('holds a capture pause against a menu resume until released', () => {
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: () => frame,
    });
    const release = controller.holdPause!();
    controller.resume();
    expect(frame.send.mock.calls.map(([type]) => type)).toEqual(['lifecycle.pause']);
    release(true);
    expect(frame.send.mock.calls.map(([type]) => type)).toEqual(['lifecycle.pause', 'lifecycle.resume']);
    controller.dispose();
  });

  it('loads a saved scene in editor mode and restores the playable editor mode', async () => {
    const calls: string[] = [];
    const head: SceneHead = {
      rev: 2,
      doc: {
        schemaVersion: 1,
        game: 'game',
        scene: 'room',
        packAdapter: 'models-3d',
        layers: {},
        objects: {},
        hd2d: {},
      },
    };
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn((mode) => calls.push(mode)),
      setSettings: vi.fn(),
      send: vi.fn(),
      loadScene: vi.fn(async () => void calls.push('scene')),
      dispose: vi.fn(),
    };
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return frame;
      },
    });
    try {
      await expect(controller.loadScene!(head)).rejects.toThrow('Scene loading unavailable');
      frameOptions!.onReady!(manifest, [], false, false, true);
      await controller.loadScene!(head);
      expect(frame.loadScene).toHaveBeenCalledExactlyOnceWith(head);
      expect(calls).toEqual(['edit', 'scene', 'play']);
    } finally {
      controller.dispose();
    }
  });

  it('seeks a replay from the nearest prior keyframe using absolute ticks', async () => {
    const request = vi.fn(async (type: string, payload: unknown) => {
      void type;
      void payload;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      request,
      dispose: vi.fn(),
    };
    const recorder = new ReplayRecorder(
      { game: 'game', buildId: 'build', seed: 7, mode: 'play', device: { w: 390, h: 844, dpr: 1 }, replayable: true },
      { w: 390, h: 844, dpr: 1 },
    );
    recorder.keyframe(0, { score: 0 });
    recorder.input({ tick: 10, playerIndex: 0, source: 'keyboard', actions: { jump: true } });
    recorder.keyframe(20, { score: 1 }, { seed: 7, state: 20 });
    recorder.input({ tick: 25, playerIndex: 0, source: 'keyboard', actions: { left: true } });
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'edit',
      design: { rev: 1, doc: {} as DesignDoc },
      create: () => frame,
    });

    await controller.seekReplay!(recorder.capture(), 25);

    expect(request.mock.calls.map(([type]) => type)).toEqual([
      'test.restore',
      'test.setSeed',
      'test.renderAt',
      'test.inject',
      'test.renderAt',
    ]);
    expect(request.mock.calls[0]?.[1]).toMatchObject({ tick: 20, save: { data: { score: 1 } } });
    expect(request.mock.calls[1]?.[1]).toMatchObject({ seed: 7, state: { seed: 7, state: 20 } });
    expect(request.mock.calls[2]?.[1]).toEqual({ ms: (24 * 1000) / 60 });
    expect(request.mock.calls[4]?.[1]).toEqual({ ms: (25 * 1000) / 60 });
    controller.dispose();
  });

  it('keeps the game running when an optional snapshot is unavailable', () => {
    let options: GameFrameOptions | undefined;
    const states: { bridgeState?: string }[] = [];
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      onState: (state) => states.push(state),
      create: (value) => {
        options = value;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    options!.onReady!(manifest, [], false);
    options!.onError!({ code: 'save_unavailable', message: 'no snapshot' });
    expect(states.at(-1)?.bridgeState).toBe('ready');
    controller.dispose();
  });

  it('publishes runtime editor panel state for declared controls only', () => {
    const listeners = new Map<string, (payload: never) => void>();
    const states: { editorPanels?: Record<string, { visible: boolean; values?: Record<string, unknown> }> }[] = [];
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return () => listeners.delete(type);
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'edit',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return frame;
      },
      onState: (state) => states.push(state),
    });
    const tuning = { id: 'tuning', subcategories: [], settings: { controls: ['hero.speed'] } };
    frameOptions!.onReady!({ ...manifest, editorCategories: [tuning] } as unknown as GameManifest, [], false);
    listeners.get('editor.panels.set')!({
      panels: [
        { id: 'tuning', visible: false, values: { 'hero.speed': 7, 'hero.unknown': 9 } },
        { id: 'audio', visible: true },
      ],
    } as never);
    expect(states.at(-1)?.editorPanels).toEqual({ tuning: { visible: false, values: { 'hero.speed': 7 } } });
    controller.dispose();
  });

  it('plays a game whose controls declare keys this app predates, and notes them (core #2352)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const states: { bridgeState?: string }[] = [];
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
      onState: (state) => states.push(state),
    });
    const controls = {
      gameplay: {
        layout: 'stick',
        stick: 'move',
        buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold', grip: 'north' }],
      },
    };
    frameOptions!.onReady!({ ...manifest, inputs: { actions: {}, controls } } as unknown as GameManifest, [], false);
    expect(states.at(-1)?.bridgeState).toBe('ready');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('gameplay.buttons[0].grip'));
    warn.mockRestore();
    controller.dispose();
  });

  it('overrides only game music while editing and restores complete settings', () => {
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: () => frame,
    });
    const settings = {
      mute: false,
      volume: 0.7,
      musicVolume: 0.4,
      textScale: 1,
      reduceMotion: false,
      gameOptions: { difficulty: 'hard' },
      keyboardBindings: { jump: 'KeyJ' },
    };
    controller.setSettings(settings);
    controller.setEditorMusicMuted!(true, settings);
    expect(frame.setSettings).toHaveBeenLastCalledWith({ ...settings, musicVolume: 0 });
    const updated = { ...settings, volume: 0.5 };
    controller.setSettings(updated);
    expect(frame.setSettings).toHaveBeenLastCalledWith({ ...updated, musicVolume: 0 });
    controller.setEditorMusicMuted!(false, settings);
    expect(frame.setSettings).toHaveBeenLastCalledWith(updated);
    controller.dispose();
  });

  it('releases native entry audio using shared volume and tracks later mute changes', () => {
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const post = vi.spyOn(iframe.contentWindow!, 'postMessage');
    const frame = {
      iframe,
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      gateEntryAudio: true,
      create: () => frame,
    });
    try {
      iframe.dispatchEvent(new Event('load'));
      expect(post).not.toHaveBeenCalled();
      setVolume(0.2);
      controller.releaseEntryAudio!();
      expect(post).toHaveBeenCalledWith({ type: 'ogm.entry-audio.release.v1', volume: 0.2 }, '*');
      // A reload brings back a fresh, held gate; it must be released again or the game stays silent.
      post.mockClear();
      iframe.dispatchEvent(new Event('load'));
      expect(post).toHaveBeenCalledWith({ type: 'ogm.entry-audio.release.v1', volume: 0.2 }, '*');
      setMuted(true);
      expect(post).toHaveBeenCalledWith({ type: 'ogm.entry-audio.level.v1', volume: 0 }, '*');
    } finally {
      controller.dispose();
      setMuted(false);
      setVolume(1);
    }
  });
  it('gates startup audio until the entry transition releases it', () => {
    localStorage.setItem('ogm.hostAudio', '1');
    let options: GameFrameOptions | undefined;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      releaseAudio: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      gateEntryAudio: true,
      create: (value) => {
        options = value;
        return frame;
      },
    });
    const gate = options!.audioOutput!.destination as GainNode;
    expect(gate.gain.value).toBe(0);
    expect(options!.gateEntryAudio).toBe(true);
    expect(frame.releaseAudio).not.toHaveBeenCalled();
    controller.releaseEntryAudio!();
    // The mirrored game graph connects only now, so its music starts from the top instead of mid-song.
    expect(frame.releaseAudio).toHaveBeenCalledOnce();
    expect(gate.gain.setTargetAtTime).toHaveBeenCalledWith(1, expect.any(Number), 0.3);
    controller.dispose();
    expect(gate.disconnect).toHaveBeenCalled();
  });
  it('closes an in-flight native restore after its deadline instead of resuming it late', async () => {
    vi.useFakeTimers();
    let options: GameFrameOptions | undefined;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn(() => new Promise<SaveData<unknown>>(() => undefined)),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: async () => ({ saveSchemaVersion: 1, data: {} }),
    });
    options?.onReady?.({ ...manifest, asyncSaves: true }, [], true);
    await vi.advanceTimersByTimeAsync(0);
    expect(frame.restoreSave).toHaveBeenCalledWith(expect.anything(), { allowLegacyAck: false });
    await vi.advanceTimersByTimeAsync(55_000);
    expect(controller.state()).toMatchObject({ bridgeState: 'error', startupSaveError: true });
    expect(frame.dispose).toHaveBeenCalled();
    expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
    controller.dispose();
    vi.useRealTimers();
  });

  it('retires a startup frame when the room changes during hydration', async () => {
    let options: GameFrameOptions | undefined;
    let finish!: (save: SaveData<unknown>) => void;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn(
        () =>
          new Promise<SaveData<unknown>>((resolve) => {
            finish = resolve;
          }),
      ),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: async () => ({ saveSchemaVersion: 1, data: {} }),
      onStartupRestoreSuccess: async () => {
        throw new Error('room changed during save restore');
      },
    });
    options?.onReady?.({ ...manifest, asyncSaves: true }, [], true);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    finish({ saveSchemaVersion: 1, data: {} });
    await vi.waitFor(() => expect(controller.state().bridgeState).toBe('error'));
    expect(frame.dispose).toHaveBeenCalledOnce();
    expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
    controller.dispose();
  });
  it('drops buffered edit-mode writes when returning to play', () => {
    const callbacks = new Map<string, (payload: never) => void>();
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        callbacks.set(type, callback);
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: () => frame,
    });
    controller.setMode('edit');
    callbacks.get('save.write')?.({ saveSchemaVersion: 1, data: { edit: true } } as never);
    controller.setMode('play');
    const write = vi.fn();
    controller.onSaveWrite(write);
    expect(write).not.toHaveBeenCalled();
    controller.dispose();
  });
  it('re-enables saving only after a manual restore is acknowledged', async () => {
    let options: GameFrameOptions | undefined;
    let restored!: (save: { saveSchemaVersion: number; data: unknown }) => void;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn(
        () =>
          new Promise<{ saveSchemaVersion: number; data: unknown }>((resolve) => {
            restored = resolve;
          }),
      ),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: async () => {
        throw new Error('offline');
      },
    });
    options?.onReady?.(manifest, [], true);
    await vi.waitFor(() => expect(controller.state().startupSaveError).toBe(true));
    const recovery = controller.restoreSave({ saveSchemaVersion: 1, data: {} });
    expect(controller.state().startupSaveError).toBe(true);
    restored({ saveSchemaVersion: 1, data: {} });
    await recovery;
    controller.confirmSaveRecovery();
    expect(controller.state().startupSaveError).toBe(false);
    controller.dispose();
  });
  it('does not treat a rejected startup restore as successful', async () => {
    let options: GameFrameOptions | undefined;
    let rejectRestore!: (error: Error) => void;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn(
        () =>
          new Promise<SaveData<unknown>>((_resolve, reject) => {
            rejectRestore = reject;
          }),
      ),
      dispose: vi.fn(),
    };
    const error = vi.fn();
    const confirmed = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: async () => ({ saveSchemaVersion: 1, data: {} }),
      onStartupRestoreError: error,
      onStartupRestored: confirmed,
    });
    options?.onReady?.(manifest, [], true);
    await vi.waitFor(() => expect(frame.restoreSave).toHaveBeenCalledWith(expect.anything(), { allowLegacyAck: true }));
    rejectRestore(new Error('unsupported'));
    await vi.waitFor(() => expect(controller.state()).toMatchObject({ bridgeState: 'ready', startupSaveError: true }));
    expect(error).toHaveBeenCalledOnce();
    expect(confirmed).not.toHaveBeenCalled();
    controller.dispose();
  });
  it('cannot confirm a snapshot after the game rejects the startup design', async () => {
    let options: GameFrameOptions | undefined;
    let resolveRestore!: (save: SaveData<unknown>) => void;
    const listeners = new Map<string, (payload: never) => void>();
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn(
        () =>
          new Promise<SaveData<unknown>>((resolve) => {
            resolveRestore = resolve;
          }),
      ),
      dispose: vi.fn(),
    };
    const confirmed = vi.fn();
    const failed = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: async () => ({ saveSchemaVersion: 1, data: {} }),
      onStartupRestored: confirmed,
      onStartupRestoreError: failed,
    });
    options?.onReady?.(manifest, [], true);
    await vi.waitFor(() => expect(frame.restoreSave).toHaveBeenCalled());
    options?.onError?.({ code: 'apply_failed', message: 'invalid design' });
    resolveRestore({ saveSchemaVersion: 1, data: {} });
    await vi.waitFor(() => expect(controller.state().bridgeState).toBe('error'));
    expect(confirmed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    controller.dispose();
  });

  it('mounts through @gm/host, forwards mode, and counts rejected origins', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    let frameOptions: GameFrameOptions | undefined;
    const listeners = new Map<string, (payload: never) => void>();
    const frame = {
      bridge: { dropped: 2 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      project: vi.fn().mockResolvedValue([2, 0, -1]),
      restoreSave: vi.fn(async (save) => save),
      dispose: vi.fn(),
    };
    const states: Array<{ bridgeState: string; dropped: number }> = [];

    const controller = mountGameFrame({
      container,
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 4, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return frame;
      },
      onState: (state) => states.push({ bridgeState: state.bridgeState, dropped: state.dropped }),
    });
    expect(frameOptions).toMatchObject({
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      build: 'draft',
      mode: 'play',
      // A slow but live entry module (7-12 s over Funnel under load) must not hit "Try again" before hello.
      readyTimeoutMs: 60_000,
    });
    frameOptions?.onReady?.(manifest, []);
    listeners.get('design.applied')?.({ rev: 4, result: 'live' } as never);
    const changed = { schemaVersion: 1, globals: { gravity: 77 }, entities: {} };
    controller.applyDesign(5, changed, []);
    expect(() => controller.captureDesign?.()).toThrow();
    listeners.get('design.applied')?.({ rev: 5, result: 'live' } as never);
    expect(controller.captureDesign?.()).toEqual({ rev: 5, buildId: 'build', doc: changed });
    frame.send.mockImplementationOnce(() => {
      throw new Error('too large');
    });
    expect(() => controller.applyDesign(5, changed, [])).toThrow('too large');
    controller.applyDesign(5, changed, []);
    listeners.get('design.applied')?.({ rev: 5, result: 'live' } as never);
    expect(controller.captureDesign?.()).toEqual({ rev: 5, buildId: 'build', doc: changed });
    frameOptions?.onLoad?.({
      t: 'load.progress',
      payload: { phase: 'stream', loaded: 10, total: 100, cachedBytes: 0 },
    });
    controller.setMode('edit');
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://attacker.example' }));

    expect(frame.setMode).toHaveBeenCalledWith('edit');
    expect(frame.send).toHaveBeenCalledWith('design.apply', { rev: 4, doc: {}, patches: [] });
    expect(controller.state()).toMatchObject({
      bridgeState: 'ready',
      manifest,
      dropped: 3,
      load: { phase: 'ready', done: true },
    });
    expect(states.at(-1)).toEqual({ bridgeState: 'ready', dropped: 3 });

    controller.pick(0.25, 0.75);
    await expect(controller.project(0.25, 0.75)).resolves.toEqual([2, 0, -1]);
    expect(frame.project).toHaveBeenCalledWith(0.25, 0.75);
    await controller.project(0.25, 0.75, 'scenery:tree');
    expect(frame.project).toHaveBeenCalledWith(0.25, 0.75, 'scenery:tree');
    controller.select(['e_01BX5ZZKBKACTAV9WEVGEMMVRZ']);
    controller.camera('free');
    controller.camera('follow', 'player_0');
    const firstPlacement = controller.validatePlacement('skeleton', { position: [2, 0, 3] });
    const secondPlacement = controller.validatePlacement('bat', { position: [3, 0, 4] });
    controller.pause();
    controller.resume();
    await controller.restoreSave({ saveSchemaVersion: 1, data: { room: 'crypt' } });
    expect(frame.send).toHaveBeenCalledWith('editor.pick', { x: 0.25, y: 0.75 });
    expect(frame.send).toHaveBeenCalledWith('editor.select', { ids: ['e_01BX5ZZKBKACTAV9WEVGEMMVRZ'] });
    expect(frame.send).toHaveBeenCalledWith('editor.camera', { mode: 'free' });
    expect(frame.send).toHaveBeenCalledWith('editor.camera', { mode: 'follow', target: 'player_0' });
    expect(frame.send).toHaveBeenCalledWith('editor.validatePlacement', {
      prefab: 'skeleton',
      pose: { position: [2, 0, 3] },
    });
    expect(frame.send).not.toHaveBeenCalledWith('editor.validatePlacement', {
      prefab: 'bat',
      pose: { position: [3, 0, 4] },
    });
    listeners.get('editor.placement')?.({ ok: true } as never);
    await expect(firstPlacement).resolves.toEqual({ ok: true });
    expect(frame.send).toHaveBeenCalledWith('editor.validatePlacement', {
      prefab: 'bat',
      pose: { position: [3, 0, 4] },
    });
    listeners.get('editor.placement')?.({ ok: false, reason: 'blocked' } as never);
    await expect(secondPlacement).resolves.toEqual({ ok: false, reason: 'blocked' });
    expect(frame.send).toHaveBeenCalledWith('lifecycle.pause', {});
    expect(frame.send).toHaveBeenCalledWith('lifecycle.resume', {});
    expect(frame.restoreSave).toHaveBeenCalledWith({
      saveSchemaVersion: 1,
      data: { room: 'crypt' },
    });

    controller.applyDesign(6, changed, []);
    frameOptions?.onError?.({ code: 'apply_failed', message: 'invalid design' });
    expect(() => controller.captureDesign?.()).toThrow('Design update is not confirmed');

    controller.dispose();
    controller.dispose();
    expect(frame.dispose).toHaveBeenCalledOnce();
  });

  it('accepts an uncorrelated acknowledgment for the first and only design', () => {
    let options: GameFrameOptions | undefined;
    let applied!: (payload: { rev: number; result: 'live' }) => void;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        if (type === 'design.applied') applied = (payload) => callback(payload as never);
        return vi.fn();
      }),
      send: vi.fn(),
      sendTracked: vi.fn(() => 'apply-1'),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      dispose: vi.fn(),
    };
    const doc = { schemaVersion: 1, globals: {}, entities: {} };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 4, doc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options?.onReady?.(manifest, []);
    applied({ rev: 4, result: 'live' });
    expect(controller.captureDesign?.()).toEqual({ rev: 4, buildId: 'build', doc });
    expect(controller.captureDesignVersion?.()).toBe(1);
    controller.applyDesign(4, { ...doc, globals: { gravity: 2 } }, []);
    expect(controller.captureDesignVersion?.()).toBe(2);
    applied({ rev: 4, result: 'live' });
    expect(() => controller.captureDesign?.()).toThrow('Design update is not confirmed');
    controller.dispose();
  });

  it('confirms only the latest design when same-revision acknowledgments are missing or delayed', () => {
    let frameOptions: GameFrameOptions | undefined;
    let applied!: (payload: { rev: number; result: 'live' }, replyTo?: string) => void;
    let sequence = 0;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never, replyTo?: string) => void) => {
        if (type === 'design.applied') applied = (payload, replyTo) => callback(payload as never, replyTo);
        return vi.fn();
      }),
      send: vi.fn(),
      sendTracked: vi.fn(() => `apply-${++sequence}`),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 4, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return frame;
      },
    });
    frameOptions?.onReady?.(manifest, []);
    applied({ rev: 4, result: 'live' }, 'apply-1');
    const skipped = { schemaVersion: 1, globals: { gravity: 1 }, entities: {} };
    const latest = { schemaVersion: 1, globals: { gravity: 2 }, entities: {} };
    controller.applyDesign(4, skipped, []);
    controller.applyDesign(4, skipped, []);
    controller.applyDesign(4, latest, []);
    applied({ rev: 4, result: 'live' }, 'apply-3');
    expect(() => controller.captureDesign?.()).toThrow('Design update is not confirmed');
    applied({ rev: 4, result: 'live' }, 'apply-4');
    expect(controller.captureDesign?.()).toEqual({ rev: 4, buildId: 'build', doc: latest });
    controller.dispose();
  });

  it('adapts validated room envelopes in both directions', () => {
    const listeners = new Map<string, (payload: never) => void>();
    let frameOptions: GameFrameOptions | undefined;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const roomMessages = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return frame;
      },
      onRoomMessage: roomMessages,
    });

    controller.sendRoomMessage({
      v: 1,
      id: 'room-1',
      t: 'net.role',
      payload: { role: 'peer' },
    });
    frameOptions?.onReady?.(manifest, [['boot', 1]]);
    listeners.get('net.input')?.({ f: { seq: 2, tick: 3, axes: [], buttons: 0 } } as never);
    listeners.get('net.pause.ack')?.({ epoch: 'epoch', tick: 6 } as never);
    listeners.get('net.room.create')?.({ requestId: 'r1', maxPlayers: 2 } as never);
    controller.sendRoomMessage({
      v: 1,
      id: 'r2',
      t: 'net.room.result',
      payload: { requestId: 'r1', ok: true, invite: '/join/token' },
    });

    expect(frame.send).toHaveBeenCalledWith('net.role', { role: 'peer' });
    expect(frame.send).toHaveBeenCalledWith('net.room.result', { requestId: 'r1', ok: true, invite: '/join/token' });
    expect(roomMessages).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'net.room.create', payload: { requestId: 'r1', maxPlayers: 2 } }),
    );
    expect(roomMessages).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'ready', payload: expect.objectContaining({ manifest }) }),
    );
    expect(roomMessages).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(String),
      t: 'net.input',
      payload: { f: { seq: 2, tick: 3, axes: [], buttons: 0 } },
    });
    expect(roomMessages).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'net.pause.ack', payload: { epoch: 'epoch', tick: 6 } }),
    );
  });

  it('advertises scenes and achievements and forwards awards before the game is ready', () => {
    let frameOptions: GameFrameOptions | undefined;
    const onEvent = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      onEvent,
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });

    const award = { op: 'award', key: 'open-crypt' };
    expect(controller.state().bridgeState).toBe('connecting');
    expect(frameOptions?.capabilities).toEqual(expect.arrayContaining(['scenes', 'events.achievement']));
    frameOptions?.onEvent?.('achievement', award);
    expect(onEvent).toHaveBeenCalledWith('achievement', award);
    controller.dispose();
  });

  /* The game holds its run until the sheet answers: only a surface that shows the sheet may advertise it. */
  it('shows a run-start request in state and answers it once', () => {
    const listeners = new Map<string, (payload: never) => void>();
    const created: GameFrameOptions[] = [];
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const mount = (runOptions: boolean) =>
      mountGameFrame({
        container: document.createElement('div'),
        gamesOrigin: 'http://127.0.0.1:10001',
        gameId: 'game',
        buildId: 'build',
        mode: 'play',
        design: { rev: 0, doc: {} as DesignDoc },
        runOptions,
        onPauseRequest: vi.fn(),
        create: (options) => {
          created.push(options);
          return frame;
        },
      });
    mount(false).dispose();
    expect(created[0]?.capabilities).not.toContain('host.runOptions');
    const controller = mount(true);
    expect(created[1]?.capabilities).toContain('host.runOptions');

    listeners.get('host.runOptions')?.({ title: 'Endless', options: ['run-style'] } as never);
    expect(controller.state().runOptions).toEqual({ title: 'Endless', options: ['run-style'] });
    controller.closeRunOptions?.(true);
    controller.closeRunOptions?.(false);
    expect(controller.state().runOptions).toBeUndefined();
    expect(frame.send.mock.calls.filter(([type]) => type === 'run.options.closed')).toEqual([
      ['run.options.closed', { play: true }],
    ]);
  });

  it('surfaces the host readiness timeout as a retryable error state', () => {
    const container = document.createElement('div');
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container,
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });

    // A game without camera modes answers a watcher's Free with `unsupported`; that must not take the game away.
    const before = controller.state();
    frameOptions?.onError?.({ code: 'unsupported', message: 'camera modes are not supported' });
    expect(controller.state()).toEqual(before);

    frameOptions?.onError?.({ code: 'ready-timeout', message: 'game did not become ready in time' });

    expect(controller.state()).toMatchObject({
      bridgeState: 'error',
      error: 'game did not become ready in time',
    });
  });

  it('correlates arena hook failures without treating other action errors as arena failures', () => {
    let frameOptions: GameFrameOptions | undefined;
    const send = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'edit',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send,
          dispose: vi.fn(),
        };
      },
    });
    frameOptions?.onReady?.(manifest, []);
    const before = controller.state();
    const failures = vi.fn();
    const stop = controller.onArenaError?.(failures);
    const operationId = controller.editorArena?.({ phase: 'play', layout: [] });
    expect(operationId).toMatch(/^arena-[0-9]+$/);
    expect(send).toHaveBeenLastCalledWith('editor.arena', { phase: 'play', layout: [], operationId });
    const arenaFailure = { code: 'editor_arena_play_failed', message: 'hook failed', operationId };
    frameOptions?.onError?.(arenaFailure);
    expect(controller.state()).toEqual(before);
    expect(failures).toHaveBeenCalledWith({ phase: 'play', operationId, message: 'hook failed' });
    for (const invalid of ['', 'x'.repeat(65), 42]) {
      const badFailure = { code: 'editor_arena_play_failed', message: 'bad ID', operationId: invalid };
      frameOptions?.onError?.(badFailure);
      expect(failures).toHaveBeenCalledTimes(1);
    }
    stop?.();
    frameOptions?.onError?.(arenaFailure);
    expect(failures).toHaveBeenCalledTimes(1);

    frameOptions?.onError?.({ code: 'editor_action_failed', message: 'different action failed' });
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'editor_action_failed' });
    controller.dispose();
  });

  it('forwards arena acknowledgements and room interruptions to the editor', () => {
    const listeners = new Map<string, (payload: never) => void>();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'edit',
      design: { rev: 0, doc: {} as DesignDoc },
      create: () => ({
        bridge: { dropped: 0 },
        on: vi.fn((type: string, callback: (payload: never) => void) => {
          listeners.set(type, callback);
          return () => listeners.delete(type);
        }),
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send: vi.fn(),
        dispose: vi.fn(),
      }),
    });
    const applied = vi.fn();
    const interrupted = vi.fn();
    const stopApplied = controller.onArenaApplied?.(applied);
    const stopInterrupted = controller.onArenaInterrupted?.(interrupted);
    listeners.get('editor.arenaApplied')!({ phase: 'close', operationId: 'close-1' } as never);
    listeners.get('editor.arenaInterrupted')!({ recovered: false } as never);
    expect(applied).toHaveBeenCalledWith({ phase: 'close', operationId: 'close-1' });
    expect(interrupted).toHaveBeenCalledWith({ recovered: false });
    stopApplied?.();
    stopInterrupted?.();
    expect(listeners.has('editor.arenaApplied')).toBe(false);
    expect(listeners.has('editor.arenaInterrupted')).toBe(false);
    controller.dispose();
  });

  // The SDK answers a `save.restore` it cannot read with `save_unsupported`; that is a failed Load in the pause
  // dialog, not a reason to swap the running game for the Try again screen.
  it('reports a refused save restore as a load error and leaves the game running', () => {
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    frameOptions?.onReady?.(manifest, []);
    const loadErrors: string[] = [];
    const stop = controller.onSaveLoadError((message) => loadErrors.push(message));
    const before = controller.state();

    frameOptions?.onError?.({ code: 'save_unsupported', message: 'save version is not supported' });

    expect(loadErrors).toEqual(['save version is not supported']);
    expect(controller.state()).toEqual(before);
    expect(controller.state().bridgeState).toBe('ready');

    stop();
    frameOptions?.onError?.({ code: 'save_unsupported', message: 'save version is not supported' });
    expect(loadErrors).toEqual(['save version is not supported']);
  });

  it('disables writes after a native restore fails until a successful recovery', () => {
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    frameOptions?.onReady?.(manifest, []);
    const loadError = vi.fn();
    controller.onSaveLoadError(loadError);
    frameOptions?.onError?.({ code: 'save_restore_failed', message: 'Native restore failed' });
    expect(loadError).toHaveBeenCalledWith('Load failed; saving is off');
    expect(controller.state()).toMatchObject({ startupSaveError: true });
    controller.confirmSaveRecovery();
    expect(controller.state().startupSaveError).toBe(false);
    controller.dispose();
  });

  it('retires the frame when a manual native restore times out', async () => {
    let options: GameFrameOptions | undefined;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn().mockRejectedValue(new Error('timeout')),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options?.onReady?.({ ...manifest, asyncSaves: true }, []);
    await expect(controller.restoreSave({ saveSchemaVersion: 1, data: {} })).rejects.toThrow('timeout');
    expect(controller.state()).toMatchObject({ bridgeState: 'error', startupSaveError: true });
    expect(frame.dispose).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('does not publish a rejected native restore after the frame is disposed', async () => {
    let options: GameFrameOptions | undefined;
    let rejectRestore!: (error: Error) => void;
    const onState = vi.fn();
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn(() => new Promise<SaveData<unknown>>((_, reject) => (rejectRestore = reject))),
      dispose: vi.fn(() => rejectRestore(new Error('closed'))),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
      onState,
    });
    options?.onReady?.({ ...manifest, asyncSaves: true }, []);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ bridgeState: 'ready' }));
    onState.mockClear();

    const recovery = controller.restoreSave({ saveSchemaVersion: 1, data: {} });
    controller.dispose();
    await expect(recovery).rejects.toThrow('closed');
    controller.disableSaving?.();

    expect(onState).not.toHaveBeenCalled();
  });

  it('blocks save writes immediately after a manual restore fails', async () => {
    let options: GameFrameOptions | undefined;
    let write!: (save: SaveData<unknown>) => void;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (save: never) => void) => {
        if (type === 'save.write') write = (save) => callback(save as never);
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      restoreSave: vi.fn().mockRejectedValue(new Error('unsupported')),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options?.onReady?.(manifest, []);
    const persisted = vi.fn();
    controller.onSaveWrite(persisted);
    await expect(controller.restoreSave({ saveSchemaVersion: 1, data: {} })).rejects.toThrow('unsupported');
    write({ saveSchemaVersion: 1, data: { stale: true } });
    expect(persisted).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('tracks load progress and fails only after a minute without progress', async () => {
    vi.useFakeTimers();
    let frameOptions: GameFrameOptions | undefined;
    const onLoadStalled = vi.fn();
    const states: unknown[] = [];
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
      onLoadStalled,
      onState: (state) => states.push(state),
    });

    frameOptions?.onReady?.(manifest, []);
    expect(controller.state().load).toMatchObject({ done: true });

    frameOptions?.onLoad?.({
      t: 'load.progress',
      payload: { phase: 'ready', loaded: 25, total: 100, cachedBytes: 10 },
    });
    expect(controller.state().load).toEqual({ phase: 'ready', loaded: 25, total: 100, done: false });

    await vi.advanceTimersByTimeAsync(59_000);
    frameOptions?.onLoad?.({
      t: 'load.progress',
      payload: { phase: 'ready', loaded: 50, total: 100, cachedBytes: 10 },
    });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(controller.state().bridgeState).toBe('ready');

    await vi.advanceTimersByTimeAsync(1);
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'load-stalled' });
    expect(states).toContainEqual(expect.objectContaining({ bridgeState: 'error', errorCode: 'load-stalled' }));
    expect(onLoadStalled).toHaveBeenCalledWith(expect.objectContaining({ fetchedBytes: 40, cachedBytes: 10 }));
  });

  it('waits for delayed legacy progress and completion before revealing', async () => {
    vi.useFakeTimers();
    let opts: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        opts = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    opts?.onReady?.(manifest, []);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(controller.state().firstFrame).not.toBe(true);
    opts?.onLoad?.({ t: 'load.progress', payload: { phase: 'ready', loaded: 1, total: 4, cachedBytes: 0 } });
    await vi.advanceTimersByTimeAsync(1500);
    expect(controller.state().firstFrame).not.toBe(true);
    opts?.onLoad?.({
      t: 'load.done',
      payload: { ms: 1, fetchedBytes: 4, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0, persisted: false },
    });
    expect(controller.state()).toMatchObject({ load: { done: true } });
    expect(controller.state().firstFrame).not.toBe(true);
    opts?.onLoad?.({ t: 'load.frame', payload: {} });
    expect(controller.state().firstFrame).toBe(true);
    controller.dispose();
  });

  /* Blobs compiles its shaders after its last progress report; under load that took over 20 s and "Try again" covered a
     game that then drew its first frame (#1260). A stall is silence, so the game reporting again clears it. */
  it('clears a stall when the game reports again and reveals the frame', async () => {
    vi.useFakeTimers();
    let opts: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        opts = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    opts?.onReady?.(manifest, []);
    opts?.onLoad?.({ t: 'load.progress', payload: { phase: 'ready', loaded: 950, total: 1000, cachedBytes: 0 } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'load-stalled' });
    opts?.onLoad?.({ t: 'load.frame', payload: {} });
    opts?.onLoad?.({
      t: 'load.done',
      payload: { ms: 1, fetchedBytes: 1, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0, persisted: false },
    });
    expect(controller.state()).toMatchObject({ bridgeState: 'ready', firstFrame: true, load: { done: true } });
    expect(controller.state().errorCode).toBeUndefined();
    controller.dispose();
  });

  it('keeps a bridge failure up when the game reports again', async () => {
    let opts: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        opts = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    opts?.onReady?.(manifest, []);
    opts?.onError?.({ code: 'boot_failed', message: 'boom' } as Parameters<
      NonNullable<GameFrameOptions['onError']>
    >[0]);
    opts?.onLoad?.({ t: 'load.frame', payload: {} });
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'boot_failed' });
    controller.dispose();
  });

  it.each([false, true])('times out missing first frame after ready (assets complete: %s)', async (complete) => {
    vi.useFakeTimers();
    let opts: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        opts = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    opts?.onReady?.(manifest, []);
    if (complete)
      opts?.onLoad?.({
        t: 'load.done',
        payload: { ms: 1, fetchedBytes: 1, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0, persisted: false },
      });
    await vi.advanceTimersByTimeAsync(119_999);
    expect(controller.state().bridgeState).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'first-frame-stalled' });
    opts?.onLoad?.({ t: 'load.frame', payload: {} });
    expect(controller.state()).toMatchObject({ bridgeState: 'ready', firstFrame: true });
    controller.dispose();
  });

  it.each([
    { phase: 'connecting', timeout: 60_000, code: 'load-stalled' },
    { phase: 'ready', timeout: 120_000, code: 'first-frame-stalled' },
  ])('pauses the startup timer while text entry is open during $phase', async ({ phase, timeout, code }) => {
    vi.useFakeTimers();
    let opts: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        opts = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    const progress = (loaded: number) =>
      opts?.onLoad?.({ t: 'load.progress', payload: { phase: 'ready', loaded, total: 4, cachedBytes: 0 } });
    if (phase === 'ready') opts?.onReady?.(manifest, []);
    else progress(1);
    opts?.onTextEntryChange?.(true);
    if (phase === 'ready')
      opts?.onLoad?.({
        t: 'load.done',
        payload: { ms: 1, fetchedBytes: 4, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0, persisted: false },
      });
    else progress(2);

    await vi.advanceTimersByTimeAsync(240_000);
    expect(controller.state().bridgeState).toBe(phase);
    opts?.onTextEntryChange?.(false);
    await vi.advanceTimersByTimeAsync(timeout - 1);
    expect(controller.state().bridgeState).toBe(phase);
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: code });
    controller.dispose();
  });

  it('allows a delayed frame when assets complete before the ready message', async () => {
    vi.useFakeTimers();
    let opts: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        opts = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    opts?.onLoad?.({
      t: 'load.done',
      payload: { ms: 1, fetchedBytes: 1, cachedBytes: 0, fetchedFiles: 1, cachedFiles: 0, persisted: false },
    });
    opts?.onReady?.(manifest, []);
    await vi.advanceTimersByTimeAsync(24_000);
    expect(controller.state().bridgeState).toBe('ready');
    opts?.onLoad?.({ t: 'load.frame', payload: {} });
    expect(controller.state()).toMatchObject({ bridgeState: 'ready', firstFrame: true });
    controller.dispose();
  });

  it('keeps first-frame readiness separate from asset completion', () => {
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
    });
    frameOptions?.onReady?.(manifest, []);
    expect(controller.state().firstFrame).not.toBe(true);
    frameOptions?.onLoad?.({ t: 'load.frame', payload: {} });
    expect(controller.state().firstFrame).toBe(true);
    controller.dispose();
  });

  it('marks load.done terminal and cancels the stall timer', async () => {
    vi.useFakeTimers();
    let frameOptions: GameFrameOptions | undefined;
    const onLoadDone = vi.fn();
    const onLoadStalled = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      design: { rev: 0, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return {
          bridge: { dropped: 0 },
          on: vi.fn(() => vi.fn()),
          setMode: vi.fn(),
          setSettings: vi.fn(),
          send: vi.fn(),
          dispose: vi.fn(),
        };
      },
      onLoadDone,
      onLoadStalled,
    });

    frameOptions?.onLoad?.({
      t: 'load.progress',
      payload: { phase: 'ready', loaded: 40, total: 100, cachedBytes: 20 },
    });
    const done = {
      ms: 230,
      fetchedBytes: 80,
      cachedBytes: 20,
      fetchedFiles: 2,
      cachedFiles: 1,
      persisted: true,
    };
    frameOptions?.onLoad?.({ t: 'load.done', payload: done });

    expect(controller.state().load).toEqual({ phase: 'ready', loaded: 40, total: 100, done: true });
    expect(onLoadDone).toHaveBeenCalledWith(done);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onLoadStalled).not.toHaveBeenCalled();
    expect(controller.state().bridgeState).toBe('connecting');
  });

  it('does not misattribute a late placement reply after timeout', async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, (payload: never) => void>();
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'edit',
      design: { rev: 0, doc: {} as DesignDoc },
      create: () => frame,
    });

    const first = controller.validatePlacement('skeleton', { position: [1, 0, 1] }, 10);
    const second = controller.validatePlacement('bat', { position: [2, 0, 2] }, 10);
    await vi.advanceTimersByTimeAsync(10);
    await expect(first).resolves.toEqual({ ok: false, reason: 'Placement validation timed out.' });
    expect(frame.send).not.toHaveBeenCalledWith('editor.validatePlacement', {
      prefab: 'bat',
      pose: { position: [2, 0, 2] },
    });

    listeners.get('editor.placement')?.({ ok: true } as never);
    expect(frame.send).toHaveBeenCalledWith('editor.validatePlacement', {
      prefab: 'bat',
      pose: { position: [2, 0, 2] },
    });
    listeners.get('editor.placement')?.({ ok: false, reason: 'blocked' } as never);
    await expect(second).resolves.toEqual({ ok: false, reason: 'blocked' });
  });
});
