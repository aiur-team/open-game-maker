import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReplayRecorder, type GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';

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
  it('keeps the edit hold until the running game confirms the latest design', async () => {
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockResolvedValue(undefined),
      applyLiveDesign: vi.fn(({ patches }: { patches: readonly unknown[] }) =>
        patches.length ? Promise.reject(new Error('design refused')) : Promise.resolve(),
      ),
    };
    let options: GameFrameOptions | undefined;
    const initial: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: initial },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const design = { ...initial, globals: { speed: 2 } };
    const patches = [{ op: 'add' as const, path: ['globals', 'speed'], value: 2 }];
    controller.applyDesign(1, design, patches);
    controller.applyDesign(2, design, []);

    await expect(controller.switchLiveMode!('play')).rejects.toMatchObject({
      message: expect.stringContaining('design refused'),
    });
    expect(frame.changeLiveMode.mock.calls).toEqual([['edit']]);
    expect(frame.applyLiveDesign).toHaveBeenLastCalledWith({ rev: 2, doc: design, patches });

    frame.applyLiveDesign.mockResolvedValue(undefined);
    await controller.switchLiveMode!('play');
    expect(frame.changeLiveMode.mock.calls).toEqual([['edit'], ['play']]);
    controller.dispose();
  });

  it('uses a temporary Arena mode and retries unapplied live scenes after Arena close', async () => {
    let onArenaApplied!: (payload: { phase: 'reset' | 'close'; operationId: string }) => void;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: unknown) => {
        if (type === 'editor.arenaApplied') onArenaApplied = callback as typeof onArenaApplied;
        return vi.fn();
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockResolvedValue(undefined),
      applyScene: vi.fn().mockRejectedValueOnce(new Error('close the arena first')).mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 0, doc: { schemaVersion: 1, globals: {}, entities: {} } },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    try {
      options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
      await controller.switchLiveMode!('edit');
      controller.setArenaMode!('play');
      expect(frame.setMode).toHaveBeenLastCalledWith('play');
      expect(frame.changeLiveMode.mock.calls).toEqual([['edit']]);
      const scene = {
        schemaVersion: 1,
        game: 'game',
        scene: 'room',
        packAdapter: 'test',
        layers: {},
        objects: {},
        hd2d: {},
      } as const;
      controller.applyScene!(scene);
      await vi.waitFor(() => expect(frame.applyScene).toHaveBeenCalledOnce());
      onArenaApplied({ phase: 'close', operationId: 'close' });
      await vi.waitFor(() => expect(frame.applyScene).toHaveBeenCalledTimes(2));
      expect(frame.applyScene).toHaveBeenLastCalledWith(scene);
      expect(frame.changeLiveMode.mock.calls).toEqual([['edit']]);
    } finally {
      controller.dispose();
    }
  });

  it('delivers design updates arriving around the Play acknowledgement in revision order', async () => {
    let finishPlay!: () => void;
    const pendingPlay = new Promise<void>((resolve) => {
      finishPlay = resolve;
    });
    let finishDesign!: () => void;
    const pendingDesign = new Promise<void>((resolve) => {
      finishDesign = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn((mode: 'play' | 'edit') => (mode === 'play' ? pendingPlay : Promise.resolve())),
      applyLiveDesign: vi.fn().mockReturnValueOnce(pendingDesign).mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const initial: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: initial },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const switching = controller.switchLiveMode!('play');
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledWith('play'));
    const second = { ...initial, globals: { speed: 2 } };
    controller.applyDesign(2, second, []);
    finishPlay();
    await switching;
    await vi.waitFor(() => expect(frame.applyLiveDesign).toHaveBeenCalledWith({ rev: 2, doc: second, patches: [] }));

    const third = { ...initial, globals: { speed: 3 } };
    controller.applyDesign(3, third, []);
    expect(frame.send).not.toHaveBeenCalledWith('design.apply', { rev: 3, doc: third, patches: [] });
    finishDesign();
    await vi.waitFor(() => expect(frame.applyLiveDesign).toHaveBeenCalledWith({ rev: 3, doc: third, patches: [] }));
    controller.dispose();
  });

  it('delivers only checkpoints from an acknowledged Play transition', async () => {
    const listeners = new Map<string, Set<(payload: never) => void>>();
    let acknowledge!: () => void;
    let reject!: (error: Error) => void;
    const refused = new Promise<void>((_resolve, fail) => {
      reject = fail;
    });
    const accepted = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        const callbacks = listeners.get(type) ?? new Set();
        callbacks.add(callback);
        listeners.set(type, callbacks);
        return () => callbacks.delete(callback);
      }),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    const persist = vi.fn();
    const observe = vi.fn();
    controller.onSaveWrite(persist);
    controller.observeSaveWrite!(observe);

    const emitSave = (room: string) => {
      const checkpoint = { saveSchemaVersion: 1, data: { room } };
      for (const callback of listeners.get('save.write') ?? []) callback(checkpoint as never);
      return checkpoint;
    };
    await controller.switchLiveMode!('edit');
    emitSave('editing');
    frame.changeLiveMode.mockReturnValueOnce(refused);
    const rejectedPlay = controller.switchLiveMode!('play');
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledWith('play'));
    emitSave('rejected');
    reject(new Error('Play refused'));
    await expect(rejectedPlay).rejects.toMatchObject({ message: expect.stringContaining('Play refused') });

    frame.changeLiveMode.mockClear().mockReturnValueOnce(accepted);
    const switching = controller.switchLiveMode!('play');
    await vi.waitFor(() => expect(frame.changeLiveMode.mock.calls).toEqual([['play']]));
    const checkpoint = emitSave('resuming');
    expect(persist).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();

    acknowledge();
    await switching;
    expect(persist.mock.calls).toEqual([[checkpoint]]);
    expect(observe.mock.calls).toEqual([[checkpoint]]);
    controller.dispose();
  });

  it('coalesces drag previews and applies the saved edit before Play even if a preview times out', async () => {
    let finishFirst!: () => void;
    const first = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    let failLatest!: (error: Error) => void;
    const latest = new Promise<void>((_resolve, reject) => {
      failLatest = reject;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockResolvedValue(undefined),
      applyLiveDesign: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(latest).mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const initial: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: initial },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const preview = (speed: number) =>
      (controller.previewDesign ?? controller.applyDesign)(1, { ...initial, globals: { speed } }, []);
    preview(1);
    await vi.waitFor(() => expect(frame.applyLiveDesign).toHaveBeenCalledTimes(1));
    for (let speed = 2; speed <= 20; speed += 1) preview(speed);
    finishFirst();
    await vi.waitFor(() => expect(frame.applyLiveDesign).toHaveBeenCalledTimes(2));
    expect(frame.applyLiveDesign).toHaveBeenLastCalledWith({
      rev: 1,
      doc: { ...initial, globals: { speed: 20 } },
      patches: [],
    });

    preview(21);
    preview(22);
    const committed = { ...initial, globals: { speed: 23 } };
    const patches = [{ op: 'add' as const, path: ['globals', 'speed'], value: 23 }];
    controller.applyDesign(2, committed, patches);
    const playing = controller.switchLiveMode!('play');
    failLatest(new BridgeError('timeout'));
    await playing;
    expect(frame.applyLiveDesign).toHaveBeenCalledTimes(3);
    expect(frame.applyLiveDesign).toHaveBeenLastCalledWith({ rev: 2, doc: committed, patches });
    expect(frame.changeLiveMode).toHaveBeenLastCalledWith('play');
    controller.dispose();
  });

  it('reports a rejected live mode change without switching host controls', async () => {
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockRejectedValue(new Error('refused')),
    };
    let frameOptions: GameFrameOptions | undefined;
    const error = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      onLiveEditError: error,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return frame;
      },
    });
    frameOptions!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await expect(controller.switchLiveMode!('edit')).rejects.toThrow();
    expect(error).toHaveBeenCalledOnce();
    expect(frame.setMode).not.toHaveBeenCalled();
    await expect(controller.switchLiveMode!('play')).resolves.toBeUndefined();
    controller.dispose();
  });

  it('releases an accepted edit hold if creator access is revoked while waiting for its acknowledgement', async () => {
    let allowed = true;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn((mode: 'play' | 'edit') => (mode === 'edit' ? pending : Promise.resolve())),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: () => allowed,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    const switching = controller.switchLiveMode!('edit');
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledWith('edit'));
    allowed = false;
    finish();
    await expect(switching).rejects.toThrow();
    expect(frame.changeLiveMode).toHaveBeenCalledWith('play');
    expect(frame.setMode).not.toHaveBeenCalledWith('edit');
    controller.dispose();
  });

  it('requests frame recovery when forced play fails after edit access is revoked', async () => {
    let allowed = true;
    let finish!: () => void;
    const edit = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const recover = vi.fn();
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn((mode: 'play' | 'edit') => (mode === 'edit' ? edit : Promise.reject(new Error('timeout')))),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: () => allowed,
      onLiveEditUnrecoverable: recover,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    const switching = controller.switchLiveMode!('edit');
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledWith('edit'));
    allowed = false;
    finish();
    await expect(switching).rejects.toThrow();
    expect(recover).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('reconciles to play if access is revoked while an edit rollback is pending', async () => {
    let allowed = true;
    let finish!: () => void;
    const rollback = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('timeout'))
        .mockReturnValueOnce(rollback)
        .mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: () => allowed,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const switching = controller.switchLiveMode!('play');
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledTimes(3));
    allowed = false;
    finish();
    await expect(switching).rejects.toMatchObject({ message: expect.stringContaining('timeout') });
    expect(frame.changeLiveMode.mock.calls.map(([mode]) => mode)).toEqual(['edit', 'play', 'edit', 'play']);
    controller.dispose();
  });

  it('records the acknowledged play mode even if access returns during reconciliation', async () => {
    let allowed = true;
    let finishRollback!: () => void;
    let finishPlay!: () => void;
    const rollback = new Promise<void>((resolve) => {
      finishRollback = resolve;
    });
    const play = new Promise<void>((resolve) => {
      finishPlay = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('timeout'))
        .mockReturnValueOnce(rollback)
        .mockReturnValueOnce(play)
        .mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: () => allowed,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const switching = controller.switchLiveMode!('play');
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledTimes(3));
    allowed = false;
    finishRollback();
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledTimes(4));
    allowed = true;
    finishPlay();
    await expect(switching).rejects.toMatchObject({ message: expect.stringContaining('timeout') });
    await controller.switchLiveMode!('play');
    expect(frame.changeLiveMode).toHaveBeenCalledTimes(4);
    controller.dispose();
  });

  it('restores the previous mode when a mode acknowledgement is lost', async () => {
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await expect(controller.switchLiveMode!('edit')).rejects.toMatchObject({
      message: expect.stringContaining('timeout'),
    });
    expect(frame.changeLiveMode.mock.calls.map(([mode]) => mode)).toEqual(['edit', 'play']);
    controller.dispose();
  });

  it('keeps the latest requested mode when an older request for the same mode fails', async () => {
    let rejectFirstEdit!: (error: Error) => void;
    const firstEdit = new Promise<void>((_resolve, reject) => (rejectFirstEdit = reject));
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockReturnValueOnce(firstEdit).mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} } },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] }, [], false);
    const rejectedEdit = expect(controller.switchLiveMode!('edit')).rejects.toMatchObject({
      message: expect.stringContaining('timeout'),
    });
    await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledExactlyOnceWith('edit'));
    const queuedPlay = controller.switchLiveMode!('play');
    const queuedEdit = controller.switchLiveMode!('edit');
    rejectFirstEdit(new Error('timeout'));
    await Promise.all([rejectedEdit, queuedPlay, queuedEdit]);

    expect(frame.changeLiveMode.mock.calls).toEqual([['edit'], ['play'], ['play'], ['edit']]);
    expect(frame.setMode).not.toHaveBeenCalled();
    frame.changeLiveMode.mockClear();
    await controller.switchLiveMode!('play');
    expect(frame.changeLiveMode).toHaveBeenCalledExactlyOnceWith('play');
    controller.dispose();
  });

  it('never restores edit after access is revoked and the play acknowledgement is lost', async () => {
    let allowed = true;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: () => allowed,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    allowed = false;
    await expect(controller.switchLiveMode!('play')).rejects.toMatchObject({
      message: expect.stringContaining('timeout'),
    });
    expect(frame.changeLiveMode.mock.calls.map(([mode]) => mode)).toEqual(['edit', 'play', 'play']);
    controller.dispose();
  });

  it('requests frame recovery if both a mode acknowledgement and its reconciliation fail', async () => {
    const recover = vi.fn();
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockRejectedValue(new Error('timeout')),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      onLiveEditUnrecoverable: recover,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await expect(controller.switchLiveMode!('edit')).rejects.toMatchObject({
      message: expect.stringContaining('timeout'),
    });
    expect(recover).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('orders live scene updates between acknowledged edit and play transitions', async () => {
    const events: string[] = [];
    let releaseEdit!: () => void;
    const edit = new Promise<void>((resolve) => {
      releaseEdit = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn(async (mode: 'play' | 'edit') => {
        events.push(mode);
        if (mode === 'edit') await edit;
      }),
      applyScene: vi.fn(async () => {
        events.push('scene');
      }),
    };
    let frameOptions: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (options) => {
        frameOptions = options;
        return frame;
      },
    });
    frameOptions!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    controller.setMode('edit');
    controller.applyScene!({
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'test',
      layers: {},
      objects: {},
      hd2d: {},
    });
    controller.setMode('play');
    await vi.waitFor(() => expect(events).toEqual(['edit']));
    releaseEdit();
    await vi.waitFor(() => expect(events).toEqual(['edit', 'scene', 'play']));
    expect(frame.setMode).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('ignores late scene snapshots after Play is requested', async () => {
    let finishPlay!: () => void;
    const pendingPlay = new Promise<void>((resolve) => {
      finishPlay = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn((mode: 'play' | 'edit') => (mode === 'play' ? pendingPlay : Promise.resolve())),
      applyScene: vi.fn().mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const onLiveEditError = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      onLiveEditError,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    const scene = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'test',
      layers: {},
      objects: {},
      hd2d: {},
    } as const;
    try {
      options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
      await controller.switchLiveMode!('edit');
      controller.applyScene!(scene);
      const switching = controller.switchLiveMode!('play');
      await vi.waitFor(() => expect(frame.changeLiveMode).toHaveBeenCalledWith('play'));
      controller.applyScene!({ ...scene, scene: 'late-during-play-request' });
      finishPlay();
      await switching;
      controller.applyScene!({ ...scene, scene: 'late-after-play-ack' });

      await controller.switchLiveMode!('edit');
      const nextScene = { ...scene, scene: 'next-room' };
      controller.applyScene!(nextScene);
      await controller.switchLiveMode!('play');

      expect(frame.applyScene.mock.calls).toEqual([[scene], [nextScene]]);
      expect(onLiveEditError).not.toHaveBeenCalled();
    } finally {
      finishPlay();
      controller.dispose();
    }
  });

  it.each([
    ['coalesces updates to the same scene', 'room', [1, 3], false],
    ['preserves updates to different scenes', 'other-room', [1, 2, 3], false],
    ['delivers other pending scenes after a rejected snapshot', 'other-room', [1, 2, 3], true],
  ] as const)('%s before Play', async (_label, lastScene, expectedWidths, rejectFirst) => {
    let finish!: () => void;
    const blocked = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn(async () => undefined),
      applyScene: vi
        .fn()
        .mockImplementationOnce(async () => {
          await blocked;
          if (rejectFirst) throw new Error('scene refused');
        })
        .mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const doc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'test',
      layers: {},
      objects: {},
      hd2d: {},
    } as const;
    controller.applyScene!({ ...doc, bounds: { width: 1, height: 1 } });
    await vi.waitFor(() => expect(frame.applyScene).toHaveBeenCalledTimes(1));
    controller.applyScene!({ ...doc, bounds: { width: 2, height: 1 } });
    controller.applyScene!({ ...doc, scene: lastScene, bounds: { width: 3, height: 1 } });
    if (rejectFirst) {
      finish();
      await vi.waitFor(() => expect(frame.applyScene).toHaveBeenCalledTimes(3));
    }
    const play = controller.switchLiveMode!('play');
    finish();
    await play;
    expect(frame.applyScene.mock.calls.map(([scene]) => scene.bounds.width)).toEqual(expectedWidths);
    expect(frame.applyScene).toHaveBeenLastCalledWith({ ...doc, scene: lastScene, bounds: { width: 3, height: 1 } });
    expect(frame.changeLiveMode).toHaveBeenLastCalledWith('play');
    expect(frame.applyScene.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      frame.changeLiveMode.mock.invocationCallOrder.at(-1)!,
    );
    controller.dispose();
  });

  it.each([
    ['times out', new BridgeError('timeout'), true],
    ['is declined', new Error('live scene edit was not confirmed'), false],
  ])('recovers to Play only if the scene request %s on the bridge', async (_case, failure, recoverToPlay) => {
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      changeLiveMode: vi.fn().mockResolvedValue(undefined),
      applyScene: vi.fn().mockRejectedValue(failure),
    };
    let options: GameFrameOptions | undefined;
    const recover = vi.fn();
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      onLiveEditUnrecoverable: recover,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    controller.applyScene!({
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'test',
      layers: {},
      objects: {},
      hd2d: {},
    });

    await expect(controller.switchLiveMode!('play')).rejects.toBe(failure);
    expect(frame.applyScene).toHaveBeenCalledTimes(2);
    expect(frame.changeLiveMode).not.toHaveBeenCalledWith('play');
    expect(recover.mock.calls).toEqual(recoverToPlay ? [['play']] : []);
    controller.dispose();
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

  it('rejects replay operations before restoring state into a live edit hold', async () => {
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
      request: vi.fn().mockResolvedValue(undefined),
      changeLiveMode: vi.fn().mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const device = { w: 390, h: 844, dpr: 1 };
    const recorder = new ReplayRecorder(
      { game: 'game', buildId: 'build', seed: 7, mode: 'play', device, replayable: true },
      device,
    );
    recorder.keyframe(0, { score: 0 });
    const replay = recorder.capture();

    await expect(controller.seekReplay!(replay, 1)).rejects.toMatchObject({
      message: expect.stringContaining('live edit'),
    });
    await expect(controller.verifyReplay!(replay)).rejects.toMatchObject({
      message: expect.stringContaining('live edit'),
    });
    expect(frame.request).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('publishes runtime editor panel state for declared controls and Arena action counts', () => {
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
    frameOptions!.onReady!(
      {
        ...manifest,
        editorPanels: [
          { id: 'tuning', controls: ['hero.speed'] },
          {
            id: 'arena',
            controls: ['enemy.count'],
            actions: [
              { id: 'enemy.spawn.goblin', label: 'Spawn Goblin' },
              { id: 'enemy.clear', label: 'Clear' },
            ],
          },
        ],
      },
      [],
      false,
    );
    listeners.get('editor.panels.set')!({
      panels: [
        { id: 'tuning', visible: false, values: { 'hero.speed': 7, 'hero.unknown': 9 } },
        {
          id: 'arena',
          visible: true,
          values: { 'enemy.count': 4, 'enemy.spawn.goblin': 2, 'enemy.clear': 3, 'enemy.spawn.unknown': 9 },
        },
        { id: 'audio', visible: true },
      ],
    } as never);
    expect(states.at(-1)?.editorPanels).toEqual({
      tuning: { visible: false, values: { 'hero.speed': 7 } },
      arena: { visible: true, values: { 'enemy.count': 4, 'enemy.spawn.goblin': 2, 'enemy.clear': 3 } },
    });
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
  it('does not consume startup writes when an away observer subscribes first', () => {
    const listeners = new Map<string, Set<(payload: never) => void>>();
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        const callbacks = listeners.get(type) ?? new Set();
        callbacks.add(callback);
        listeners.set(type, callbacks);
        return () => callbacks.delete(callback);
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
    const observe = vi.fn();
    controller.observeSaveWrite!(observe);
    const migrated = { saveSchemaVersion: 1, data: { migrated: true } };
    for (const callback of listeners.get('save.write') ?? []) callback(migrated as never);
    const persist = vi.fn();
    controller.onSaveWrite(persist);
    expect(observe).toHaveBeenCalledWith(migrated);
    expect(persist).toHaveBeenCalledWith(migrated);
    controller.dispose();
  });
  it('restores a save before releasing an acknowledged startup hold', async () => {
    let options: GameFrameOptions | undefined;
    let resolveSave!: (save: { saveSchemaVersion: number; data: unknown }) => void;
    let restored!: () => void;
    let startupWrite!: (value: { saveSchemaVersion: number; data: unknown }) => void;
    const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: (payload: never) => void) => {
        if (type === 'save.restored') restored = () => callback(undefined as never);
        if (type === 'save.write') startupWrite = (value) => callback(value as never);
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
      create: (value) => {
        options = value;
        return frame;
      },
      startupRestore: () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    });
    expect(options?.startupHold).toBe(true);
    options?.onReady?.(manifest, [], true);
    expect(controller.state().bridgeState).toBe('connecting');
    await vi.waitFor(() => expect(resolveSave).toBeTypeOf('function'));
    resolveSave(save);
    await vi.waitFor(() => expect(frame.send).toHaveBeenCalledWith('save.restore', save));
    expect(controller.state().bridgeState).toBe('connecting');
    startupWrite(save);
    restored();
    await vi.waitFor(() => expect(controller.state().bridgeState).toBe('ready'));
    expect(frame.send.mock.calls.map(([type]) => type)).toEqual(['design.apply', 'save.restore', 'lifecycle.resume']);
    const onSaveWrite = vi.fn();
    controller.onSaveWrite(onSaveWrite);
    expect(onSaveWrite).toHaveBeenCalledWith(save);
    controller.dispose();
  });
  it('protects an existing save when a legacy game cannot hold startup', async () => {
    let options: GameFrameOptions | undefined;
    const restore = vi.fn().mockResolvedValue({ saveSchemaVersion: 1, data: {} });
    const error = vi.fn();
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
      startupRestore: restore,
      onStartupRestoreError: error,
    });
    options?.onReady?.({ ...manifest, saves: true }, []);
    await vi.waitFor(() =>
      expect(controller.state()).toMatchObject({
        bridgeState: 'ready',
        startupSaveError: true,
        startupRecoveryUnavailable: true,
      }),
    );
    expect(restore).toHaveBeenCalledOnce();
    expect(frame.send).not.toHaveBeenCalledWith('save.restore', expect.anything());
    expect(error).toHaveBeenCalledOnce();
    controller.dispose();
  });
  it('keeps saving available for a legacy game with no existing save', async () => {
    let options: GameFrameOptions | undefined;
    const restore = vi.fn().mockResolvedValue(undefined);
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
      startupRestore: restore,
    });
    options?.onReady?.({ ...manifest, saves: true }, []);
    await vi.waitFor(() => expect(controller.state().bridgeState).toBe('ready'));
    expect(restore).toHaveBeenCalledOnce();
    expect(controller.state().startupSaveError).toBeUndefined();
    controller.dispose();
  });
  it('disables legacy manual recovery when the startup lookup fails', async () => {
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
        throw new Error('lookup failed');
      },
    });
    options?.onReady?.({ ...manifest, saves: true }, []);
    await vi.waitFor(() =>
      expect(controller.state()).toMatchObject({
        bridgeState: 'ready',
        startupSaveError: true,
        startupRecoveryUnavailable: true,
      }),
    );
    controller.dispose();
  });
  it('disables saving for the session when the startup load fails', async () => {
    let options: GameFrameOptions | undefined;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const error = vi.fn();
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
      onStartupRestoreError: error,
    });
    options?.onReady?.(manifest, [], true);
    await vi.waitFor(() => expect(controller.state()).toMatchObject({ bridgeState: 'ready', startupSaveError: true }));
    expect(error).toHaveBeenCalledOnce();
    expect(frame.send).toHaveBeenCalledWith('lifecycle.resume', {});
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
    let lateAck!: () => void;
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn((type: string, callback: () => void) => {
        if (type === 'save.restored') lateAck = callback;
        return vi.fn();
      }),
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
    lateAck();
    expect(controller.state().startupSaveError).toBe(true);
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
    const frame = {
      bridge: { dropped: 0 },
      on: vi.fn(() => vi.fn()),
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    };
    const error = vi.fn();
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
    });
    options?.onReady?.(manifest, [], true);
    await vi.waitFor(() => expect(frame.send).toHaveBeenCalledWith('save.restore', expect.anything()));
    options?.onError?.({ code: 'save_unsupported', message: 'unsupported' });
    await vi.waitFor(() => expect(controller.state()).toMatchObject({ bridgeState: 'ready', startupSaveError: true }));
    expect(error).toHaveBeenCalledOnce();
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
      readyTimeoutMs: 30_000,
    });
    frameOptions?.onReady?.(manifest, []);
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

    controller.dispose();
    controller.dispose();
    expect(frame.dispose).toHaveBeenCalledOnce();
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

  it('tracks load progress and fails only after twenty seconds without progress', async () => {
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

    await vi.advanceTimersByTimeAsync(19_000);
    frameOptions?.onLoad?.({
      t: 'load.progress',
      payload: { phase: 'ready', loaded: 50, total: 100, cachedBytes: 10 },
    });
    await vi.advanceTimersByTimeAsync(19_999);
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
    await vi.advanceTimersByTimeAsync(20_000);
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
    await vi.advanceTimersByTimeAsync(complete ? 59_999 : 19_999);
    expect(controller.state().bridgeState).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'first-frame-stalled' });
    opts?.onLoad?.({ t: 'load.frame', payload: {} });
    expect(controller.state()).toMatchObject({ bridgeState: 'ready', firstFrame: true });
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

  it('expires queued placements without misattributing a late reply', async () => {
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
    const onQueuedResult = vi.fn();
    void controller.validatePlacement('bat', { position: [2, 0, 2] }, 10).then(onQueuedResult);
    const successor = controller.validatePlacement('tree', { position: [3, 0, 3] }, 20);
    await vi.advanceTimersByTimeAsync(10);
    await expect(first).resolves.toEqual({ ok: false, reason: 'Placement validation timed out.' });
    expect(onQueuedResult).toHaveBeenCalledWith({ ok: false, reason: 'Placement validation timed out.' });
    const onLaterResult = vi.fn();
    void controller.validatePlacement('rock', { position: [4, 0, 4] }, 5).then(onLaterResult);
    await vi.advanceTimersByTimeAsync(5);
    expect(onLaterResult).toHaveBeenCalledWith({ ok: false, reason: 'Placement validation timed out.' });
    expect(frame.send).not.toHaveBeenCalledWith(
      'editor.validatePlacement',
      expect.objectContaining({ prefab: 'tree' }),
    );

    listeners.get('editor.placement')?.({ ok: true } as never);
    expect(frame.send).not.toHaveBeenCalledWith('editor.validatePlacement', expect.objectContaining({ prefab: 'bat' }));
    expect(frame.send).toHaveBeenCalledWith('editor.validatePlacement', {
      prefab: 'tree',
      pose: { position: [3, 0, 3] },
    });
    listeners.get('editor.placement')?.({ ok: false, reason: 'blocked' } as never);
    await expect(successor).resolves.toEqual({ ok: false, reason: 'blocked' });
    expect(frame.send).not.toHaveBeenCalledWith(
      'editor.validatePlacement',
      expect.objectContaining({ prefab: 'rock' }),
    );
    controller.dispose();
  });

  it('allows Play to drain placement validations behind a lost reply', async () => {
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
      changeLiveMode: vi.fn().mockResolvedValue(undefined),
    };
    let options: GameFrameOptions | undefined;
    const controller = mountGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'http://127.0.0.1:10001',
      gameId: 'game',
      buildId: 'build',
      mode: 'play',
      allowLiveEdit: true,
      design: { rev: 1, doc: {} as DesignDoc },
      create: (value) => {
        options = value;
        return frame;
      },
    });
    options!.onReady!({ ...manifest, capabilities: ['live-edit'] } as GameManifest, [], false);
    await controller.switchLiveMode!('edit');
    const pose = { position: [1, 0, 1] as [number, number, number] };
    const first = controller.validatePlacement('skeleton', pose, 20);
    const second = vi.fn();
    void controller.validatePlacement('bat', pose, 10).then(second);
    await vi.advanceTimersByTimeAsync(10);
    expect(second).toHaveBeenCalledWith({ ok: false, reason: 'Placement validation timed out.' });
    await vi.advanceTimersByTimeAsync(10);
    await expect(first).resolves.toEqual({ ok: false, reason: 'Placement validation timed out.' });

    const third = vi.fn();
    void controller.validatePlacement('ghost', pose, 10).then(third);
    await vi.advanceTimersByTimeAsync(10);
    expect(third).toHaveBeenCalledWith({ ok: false, reason: 'Placement validation timed out.' });
    listeners.get('editor.placement')?.({ ok: false, reason: 'stale' } as never);
    expect(frame.send.mock.calls.filter(([type]) => type === 'editor.validatePlacement')).toEqual([
      ['editor.validatePlacement', { prefab: 'skeleton', pose }],
    ]);
    const recovered = controller.validatePlacement('goblin', pose, 10);
    listeners.get('editor.placement')?.({ ok: true } as never);
    await expect(recovered).resolves.toEqual({ ok: true });
    controller.dispose();
  });
});
