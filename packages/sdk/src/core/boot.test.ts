import type { Envelope, HostToGame } from '@ogm/contracts';
import { BRIDGE_MAX_BYTES } from '@ogm/contracts/bridge';
import { OWNED_DATA_PLAY } from '@ogm/contracts/owned-data';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { boot } from './boot.js';
import { RuntimeImpl } from './runtime.js';
import { createShimHostV1 } from '../shim-core/host.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import * as thumbnail from '../saves/thumbnail.js';
import * as reportEncoding from '../saves/report-frame-encoding.js';

const bridge = vi.hoisted(() => ({
  close: vi.fn(),
  hostOrigin: undefined as string | undefined,
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));

vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { hostOrigin: string; onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.hostOrigin = options.hostOrigin;
    bridge.onMessage = options.onMessage;
    return {
      ready: Promise.resolve(),
      send: bridge.send,
      close: bridge.close,
      request: vi.fn(),
      stats: () => ({ dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 }),
    };
  }),
}));

let id = 0;
const message = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  ({ v: 1, id: `host-${++id}`, t, payload }) as Extract<HostToGame, { t: T }>;

const hello = (build: 'draft' | 'test' | 'published' = 'draft') =>
  message('hello', {
    protocol: 1,
    capabilities: ['events'],
    mode: 'edit',
    build,
    playerIndex: 0,
  });

async function start(options: { helloBuild?: 'draft' | 'test' | 'published'; migrate?: boolean } = {}) {
  const fixture = createCounterGame(options);
  const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(hello(options.helloBuild));
  return { ...fixture, runtime: await pending };
}

describe('boot', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
    document.body.replaceChildren();
  });

  beforeEach(() => {
    const nativeStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      pseudo ? ({ content: 'none' } as CSSStyleDeclaration) : nativeStyle(element),
    );
    id = 0;
    bridge.close.mockReset();
    bridge.send.mockReset();
    bridge.hostOrigin = undefined;
    bridge.onMessage = undefined;
  });

  it('refuses a threaded runtime before mounting the game when the frame is not isolated', async () => {
    const fixture = createCounterGame();
    const mount = vi.spyOn(fixture.module, 'mount');
    fixture.module.manifest = { ...fixture.module.manifest, wasmRuntime: { family: 'emscripten', threads: true } };
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
    const rejection = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());
    await rejection;
    expect(mount).not.toHaveBeenCalled();
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        payload: expect.objectContaining({ code: 'runtime-unsupported' }),
      }),
    );
    expect(bridge.close).toHaveBeenCalledOnce();
  });

  it('reports that Mini does not support WebAssembly and closes the bridge before mounting', async () => {
    const { module } = createCounterGame();
    module.manifest = { ...module.manifest, wasmRuntime: { family: 'wasm' } };
    const mount = vi.spyOn(module, 'mount');
    const webAssembly = Object.getOwnPropertyDescriptor(globalThis, 'WebAssembly')!;
    Object.defineProperty(globalThis, 'WebAssembly', {
      configurable: true,
      get() {
        throw new TypeError('mini subset: WebAssembly is not available');
      },
    });
    try {
      const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
      const rejection = expect(pending).rejects.toThrow('Required browser feature is unavailable: WebAssembly');
      const greeting = hello();
      bridge.onMessage!({ ...greeting, payload: { ...greeting.payload, tier: 'mini' } });
      await rejection;
      expect(mount).not.toHaveBeenCalled();
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'runtime-unsupported' }) }),
      );
      expect(bridge.close).toHaveBeenCalledOnce();
    } finally {
      Object.defineProperty(globalThis, 'WebAssembly', webAssembly);
    }
  });

  it('closes the bridge even if reporting an unsupported runtime fails', async () => {
    const fixture = createCounterGame();
    fixture.module.manifest = { ...fixture.module.manifest, wasmRuntime: { family: 'wasm', threads: true } };
    bridge.send.mockImplementation(() => {
      throw new Error('transport closed');
    });
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
    const rejection = expect(pending).rejects.toThrow('transport closed');
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());
    await rejection;
    expect(bridge.close).toHaveBeenCalledOnce();
  });

  it('keeps report bitmaps pinned across lifecycle resume until encoding completes', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(bitmap);
    let finish!: (result: { image: string; fallback: boolean }) => void;
    vi.spyOn(reportEncoding, 'encodeReportFrame').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { runtime } = await start();
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    bridge.onMessage!(message('capture.still', { offsetMs: 0 }));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('lifecycle.resume', {}));
    now = 6_000;
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await Promise.resolve();
    expect(snapshot).toHaveBeenCalledOnce();
    expect(bitmap.close).not.toHaveBeenCalled();
    finish({ image: 'data:image/webp;base64,YWJj', fallback: false });
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'capture.frame' })));
    await new Promise((resolve) => setTimeout(resolve, 0));
    now = 11_000;
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    runtime.dispose();
  });

  it('gates local touch and gamepad during fallback without stopping simulation', async () => {
    window.history.replaceState({}, '', '/?replay=1');
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(bitmap);
    vi.spyOn(reportEncoding, 'createReportViewHold').mockImplementation((_image, onStart, onEnd) => () => {
      onStart?.();
      return () => onEnd?.();
    });
    let finish!: () => void;
    vi.spyOn(reportEncoding, 'encodeReportFrame').mockImplementation((_image, hold) => {
      const release = hold();
      return new Promise((resolve) => {
        finish = () => {
          release();
          resolve({ image: 'data:image/webp;base64,YWJj', fallback: true });
        };
      });
    });
    const { runtime } = await start();
    const impl = runtime as RuntimeImpl<unknown, unknown>;
    const accepts = vi.spyOn(impl, 'acceptHostFrame');
    impl.render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    bridge.onMessage!(message('capture.still', { offsetMs: 0 }));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    for (const source of ['touch', 'gamepad'] as const)
      bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source, actions: { go: true } }));
    expect(accepts).not.toHaveBeenCalled();
    expect(
      bridge.send.mock.calls.filter(
        ([envelope]) => envelope.t === 'replay.input' && envelope.payload.applied === false,
      ),
    ).toHaveLength(2);
    const tick = runtime.clock.tick;
    impl.advance(100);
    expect(runtime.clock.tick).toBeGreaterThan(tick);
    finish();
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'capture.frame' })));
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go: true } }));
    expect(accepts).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('delivers a menu resume only after lifecycle resume, not after an ordinary pause', async () => {
    const onMenuResume = vi.fn();
    window.addEventListener('gm-menu-resume', onMenuResume);
    const { runtime } = await start();
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('lifecycle.resume', {}));
    expect(onMenuResume).not.toHaveBeenCalled();
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('navigation.menuResume', {}));
    expect(onMenuResume).not.toHaveBeenCalled();
    bridge.onMessage!(message('lifecycle.resume', {}));
    expect(onMenuResume).toHaveBeenCalledOnce();
    // The UI can send the menu-close notification after the lifecycle resume.
    bridge.onMessage!(message('navigation.menuResume', {}));
    expect(onMenuResume).toHaveBeenCalledTimes(2);
    bridge.onMessage!(message('lifecycle.resume', {}));
    expect(onMenuResume).toHaveBeenCalledTimes(2);
    window.removeEventListener('gm-menu-resume', onMenuResume);
    runtime.dispose();
  });

  it.each([
    [false, 0],
    [true, 1],
  ])('samples a save thumbnail during play only for manual save slots (%s)', async (manualSaveSlots, caches) => {
    const create = vi.spyOn(thumbnail, 'createSaveThumbnailCache');
    const { module } = createCounterGame();
    module.manifest = { ...module.manifest, saves: true, manualSaveSlots };
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());
    const runtime = await pending;
    expect(create).toHaveBeenCalledTimes(caches);
    runtime.dispose();
  });

  it.each([false, true])('leaves Mini capture to the host with manual slots %s', async (manualSaveSlots) => {
    const create = vi.spyOn(thumbnail, 'createSaveThumbnailCache');
    const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(undefined);
    const capture = vi.spyOn(thumbnail, 'captureSaveThumbnail').mockImplementation(() => {
      throw new TypeError('mini subset: document.body is not available');
    });
    const { module } = createCounterGame();
    module.manifest = { ...module.manifest, saves: true, manualSaveSlots };
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    const greeting = hello();
    bridge.onMessage!({ ...greeting, payload: { ...greeting.payload, tier: 'mini' } });
    const runtime = await pending;
    try {
      const request = message('save.capture', {});
      bridge.onMessage!(request);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'save.captured',
          replyTo: request.id,
          payload: { save: runtime.instance.serialize() },
        }),
      );
      (runtime as RuntimeImpl<unknown, unknown>).render();
      await Promise.resolve();
      expect(create).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
      expect(snapshot).not.toHaveBeenCalled();
      const ready = bridge.send.mock.calls.find(([envelope]) => envelope.t === 'ready')?.[0];
      expect(ready?.payload.reportCaptureAsync).toBeUndefined();
    } finally {
      runtime.dispose();
    }
  });

  it('serializes the running game for a named snapshot', async () => {
    const { runtime } = await start();
    const request = message('save.capture', {});
    bridge.onMessage!(request);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'save.captured',
        replyTo: request.id,
        payload: { save: runtime.instance.serialize() },
      }),
    );
    runtime.dispose();
  });

  it('waits for native async capture and hydration before acknowledging either request', async () => {
    const { runtime } = await start();
    const save = runtime.instance.serialize();
    let captured!: (value: typeof save) => void;
    let hydrated!: () => void;
    runtime.instance.serializeAsync = () =>
      new Promise((resolve) => {
        captured = resolve;
      });
    runtime.instance.restoreAsync = () =>
      new Promise((resolve) => {
        hydrated = resolve;
      });
    const capture = message('save.capture', {});
    bridge.onMessage!(capture);
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.captured' }));
    await vi.waitFor(() => expect(captured).toBeTypeOf('function'));
    captured(save);
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.captured', replyTo: capture.id })),
    );
    const restore = message('save.restore', save);
    bridge.onMessage!(restore);
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored', replyTo: restore.id }));
    await vi.waitFor(() => expect(hydrated).toBeTypeOf('function'));
    hydrated();
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored', replyTo: restore.id })),
    );
    runtime.dispose();
  });

  it('waits for native asynchronous migration before hydrating the upgraded save', async () => {
    const { runtime } = await start({ migrate: false });
    const current = { ...runtime.instance.serialize(), saveSchemaVersion: 2 };
    runtime.instance.serialize = () => current;
    let migrate!: (value: typeof current) => void;
    runtime.instance.migrateAsync = () =>
      new Promise((resolve) => {
        migrate = resolve;
      });
    const hydrate = vi.fn(async () => undefined);
    runtime.instance.restoreAsync = hydrate;
    const request = message('save.restore', { saveSchemaVersion: 1, data: current.data });
    bridge.onMessage!(request);
    expect(hydrate).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(migrate).toBeTypeOf('function'));
    migrate(current);
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored', replyTo: request.id })),
    );
    expect(hydrate).toHaveBeenCalledWith(current);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'save.write', payload: expect.objectContaining({ reason: 'migration' }) }),
    );
    runtime.dispose();
  });

  it('serializes a synchronous restore and capture behind an async migration', async () => {
    const { runtime, metrics } = await start({ migrate: false });
    const serialize = runtime.instance.serialize.bind(runtime.instance);
    runtime.instance.serialize = () => ({ ...serialize(), saveSchemaVersion: 2 });
    const initial = runtime.instance.serialize();
    const migrated = { ...initial, data: { ...initial.data, counter: 1 } };
    const latest = { ...initial, data: { ...initial.data, counter: 2 } };
    let completeMigration!: (save: typeof initial) => void;
    runtime.instance.migrateAsync = () => new Promise((resolve) => (completeMigration = resolve));
    try {
      bridge.onMessage!(message('save.restore', { ...migrated, saveSchemaVersion: 1 }));
      await vi.waitFor(() => expect(completeMigration).toBeTypeOf('function'));

      bridge.onMessage!(message('save.restore', latest));
      const capture = message('save.capture', {});
      bridge.onMessage!(capture);
      expect(metrics.restoreCalls).toEqual([]);
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ replyTo: capture.id }));

      completeMigration(migrated);
      await vi.waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({ t: 'save.captured', replyTo: capture.id, payload: { save: latest } }),
        ),
      );
      expect(metrics.restoreCalls).toEqual([migrated, latest]);
    } finally {
      runtime.dispose();
    }
  });

  it('does not overlap a pending checkpoint with native restoration', async () => {
    const { runtime } = await start();
    const save = runtime.instance.serialize();
    let finish!: (value: typeof save) => void;
    runtime.instance.serializeAsync = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const restore = vi.fn(async () => undefined);
    runtime.instance.restoreAsync = restore;
    (runtime as RuntimeImpl<unknown, unknown>).advance(100);
    bridge.onMessage!(message('lifecycle.pause', {}));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    bridge.onMessage!(message('save.restore', save));
    expect(restore).not.toHaveBeenCalled();
    finish(save);
    await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce());
    runtime.dispose();
  });

  it.each(['restore', 'migration'])('can checkpoint dirty progress after an async %s fails', async (failure) => {
    const { runtime } = await start();
    try {
      (runtime as RuntimeImpl<unknown, unknown>).advance(100);
      const save = runtime.instance.serialize();
      const rejected = new Error('native save unavailable');
      runtime.instance.serializeAsync = async () => save;
      runtime.instance.restoreAsync =
        failure === 'restore' ? vi.fn().mockRejectedValue(rejected) : vi.fn().mockResolvedValue(undefined);
      if (failure === 'migration') runtime.instance.migrateAsync = vi.fn().mockRejectedValue(rejected);
      const request = message('save.restore', {
        ...save,
        saveSchemaVersion: failure === 'migration' ? save.saveSchemaVersion - 1 : save.saveSchemaVersion,
      });
      bridge.onMessage!(request);
      await vi.waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            t: 'error',
            replyTo: request.id,
            payload: expect.objectContaining({ code: 'save_restore_failed' }),
          }),
        ),
      );

      bridge.onMessage!(message('lifecycle.pause', {}));
      await vi.waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({ t: 'save.write', payload: { ...save, reason: 'pause' } }),
        ),
      );
    } finally {
      runtime.dispose();
    }
  });

  it('does not overlap a named capture with a checkpoint', async () => {
    const { runtime } = await start();
    const save = runtime.instance.serialize();
    let finish!: (value: typeof save) => void;
    const capture = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue(save);
    runtime.instance.serializeAsync = capture;
    bridge.onMessage!(message('save.capture', {}));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    (runtime as RuntimeImpl<unknown, unknown>).advance(100);
    bridge.onMessage!(message('lifecycle.pause', {}));
    expect(capture).toHaveBeenCalledOnce();
    finish(save);
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
    runtime.dispose();
  });

  it.each([true, false])('acknowledges ordinary async writes only when saves are enabled (%s)', async (saves) => {
    const fixture = createCounterGame();
    fixture.module.manifest = { ...fixture.module.manifest, saves };
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());
    const runtime = await pending;
    try {
      const save = runtime.instance.serialize();
      const onSaveWritten = vi.fn();
      runtime.instance.serializeAsync = async () => save;
      runtime.instance.onSaveWritten = onSaveWritten;
      (runtime as RuntimeImpl<unknown, unknown>).advance(100);
      bridge.onMessage!(message('lifecycle.pause', {}));
      const named = message('save.capture', {});
      bridge.onMessage!(named);
      await vi.waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.captured', replyTo: named.id })),
      );
      const writes = bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'save.write');
      expect(writes).toHaveLength(saves ? 1 : 0);
      if (saves) expect(onSaveWritten).toHaveBeenCalledExactlyOnceWith(save);
      else expect(onSaveWritten).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it.each([true, false])('acknowledges a deferred checkpoint only after it is posted (%s)', async (posted) => {
    const { runtime } = await start();
    try {
      const save = runtime.instance.serialize();
      const onSaveWritten = vi.fn();
      runtime.instance.serializeAsync = async () => save;
      runtime.instance.onSaveWritten = onSaveWritten;
      let complete!: (posted: boolean) => void;
      const delivery = new Promise<boolean>((resolve) => {
        complete = resolve;
      });
      bridge.send.mockImplementation((envelope) => (envelope.t === 'save.write' ? delivery : undefined));

      (runtime as RuntimeImpl<unknown, unknown>).advance(100);
      bridge.onMessage!(message('lifecycle.pause', {}));
      await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.write' })));
      expect(onSaveWritten).not.toHaveBeenCalled();
      complete(posted);
      await delivery;
      if (posted) expect(onSaveWritten).toHaveBeenCalledExactlyOnceWith(save);
      else expect(onSaveWritten).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it.each([false, true])('sends only native private saves before the bridge size check (%s)', async (gameThumbnail) => {
    const image = `data:image/webp;base64,${'Y'.repeat(4096)}`;
    const fallback = vi.spyOn(thumbnail, 'captureSaveThumbnail').mockReturnValue(image);
    const saveCache = vi.spyOn(thumbnail, 'createSaveThumbnailCache');
    const reportSnapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(undefined);
    const { module } = createCounterGame();
    module.manifest = { ...module.manifest, saves: true, manualSaveSlots: gameThumbnail };
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', { ...hello('published').payload, mode: 'play', capabilities: [OWNED_DATA_PLAY] }),
    );
    const runtime = await pending;
    try {
      (runtime as RuntimeImpl<unknown, unknown>).render();
      await Promise.resolve();
      expect(reportSnapshot).not.toHaveBeenCalled();
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'ready', payload: expect.objectContaining({ reportCaptureAsync: false }) }),
      );
      const original = runtime.instance.serialize();
      const save = { ...original, data: { ...original.data, description: 'x'.repeat(BRIDGE_MAX_BYTES - 1024) } };
      runtime.instance.serialize = () => (gameThumbnail ? { ...save, thumbnail: image } : save);
      bridge.send.mockImplementation((envelope) => {
        if (JSON.stringify(envelope).length > BRIDGE_MAX_BYTES) throw new Error('Bridge message too large');
      });
      const request = message('save.capture', {});
      bridge.onMessage!(request);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'save.captured', replyTo: request.id, payload: { save } }),
      );
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'error', replyTo: request.id }));
      expect(fallback).not.toHaveBeenCalled();
      expect(saveCache).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it('refuses a snapshot while the game says it cannot save', async () => {
    const { runtime } = await start();
    runtime.instance.canSaveNow = () => false;
    const request = message('save.capture', {});
    bridge.onMessage!(request);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        replyTo: request.id,
        payload: expect.objectContaining({ code: 'save_unavailable' }),
      }),
    );
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.captured' }));
    runtime.dispose();
  });

  it.each([false, true])(
    'keeps arena images out of saves after close (manual save slots: %s)',
    async (manualSaveSlots) => {
      const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
      const bitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
      const screenshot = 'data:image/webp;base64,YWJj';
      const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(bitmap);
      vi.spyOn(thumbnail, 'thumbnailFromFrame').mockReturnValue(screenshot);
      const capture = vi.fn(() => screenshot);
      const createCache = thumbnail.createSaveThumbnailCache;
      vi.spyOn(thumbnail, 'createSaveThumbnailCache').mockImplementation((options) =>
        createCache({ ...options, capture }),
      );
      const { module } = createCounterGame();
      const mount = module.mount;
      module.manifest = {
        ...module.manifest,
        saves: true,
        manualSaveSlots,
        editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
      };
      module.mount = async (...args) => ({ ...(await mount(...args)), editorArena: vi.fn() });
      const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
      await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
      bridge.onMessage!(hello());
      const runtime = (await pending) as RuntimeImpl<unknown, unknown>;
      const sampled = manualSaveSlots ? capture : snapshot;

      bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [] }));
      runtime.render();
      await vi.waitFor(() => expect(sampled).toHaveBeenCalledOnce());
      now.mockReturnValue(1_100);
      bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [] }));

      const saved = message('save.capture', {});
      bridge.onMessage!(saved);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'save.captured',
          replyTo: saved.id,
          payload: { save: runtime.instance.serialize() },
        }),
      );
      runtime.hooks.advanceTime(17);
      bridge.onMessage!(message('lifecycle.pause', {}));
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'save.write', payload: { ...runtime.instance.serialize(), reason: 'pause' } }),
      );
      bridge.onMessage!(message('lifecycle.resume', {}));

      if (!manualSaveSlots) {
        const currentScreenshot = 'data:image/webp;base64,ZGVm';
        vi.spyOn(thumbnail, 'captureSaveThumbnail').mockReturnValue(currentScreenshot);
        now.mockReturnValue(1_200);
        runtime.render();
        const currentSave = message('save.capture', {});
        bridge.onMessage!(currentSave);
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            t: 'save.captured',
            replyTo: currentSave.id,
            payload: { save: { ...runtime.instance.serialize(), thumbnail: currentScreenshot } },
          }),
        );
      }

      now.mockReturnValue(7_000);
      runtime.render();
      await vi.waitFor(() => expect(sampled).toHaveBeenCalledTimes(2));
      const nextSave = message('save.capture', {});
      bridge.onMessage!(nextSave);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'save.captured',
          replyTo: nextSave.id,
          payload: { save: { ...runtime.instance.serialize(), thumbnail: screenshot } },
        }),
      );
      runtime.dispose();
    },
  );

  it('answers a screenshot request even when no canvas is available', async () => {
    const { runtime } = await start({ helloBuild: 'published' });
    const request = message('report.capture', {});
    bridge.onMessage!(request);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'report.captured',
        replyTo: request.id,
        payload: { screenshot: undefined },
      }),
    );
    runtime.dispose();
  });

  it('answers a report from the stored report frame when the game has no save thumbnails', async () => {
    const bitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
    const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(bitmap);
    const fromFrame = vi.spyOn(thumbnail, 'thumbnailFromFrame').mockReturnValue('data:image/webp;base64,YWJj');
    const { runtime } = await start({ helloBuild: 'published' });
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    bridge.onMessage!(message('report.capture', {}));
    expect(fromFrame).toHaveBeenCalledWith(bitmap);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'report.captured', payload: { screenshot: 'data:image/webp;base64,YWJj' } }),
    );
    runtime.dispose();
  });

  it('returns the sampled game canvas in a published build', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 450;
    document.body.append(canvas);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 200,
      bottom: 100,
      width: 200,
      height: 100,
    } as DOMRect);
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255, 1, 0, 0, 255]) }),
    } as unknown as CanvasRenderingContext2D);
    const image = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,YWJj');
    const { runtime } = await start({ helloBuild: 'published' });
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await Promise.resolve();
    const request = message('report.capture', {});
    bridge.onMessage!(request);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'report.captured',
        replyTo: request.id,
        payload: { screenshot: 'data:image/webp;base64,YWJj' },
      }),
    );
    runtime.dispose();
    context.mockRestore();
    image.mockRestore();
    canvas.remove();
  });

  it('acknowledges suspend while mounting without writing after mount finishes', async () => {
    const { module } = createCounterGame();
    const mount = module.mount;
    let releaseMount!: () => void;
    const readyToMount = new Promise<void>((resolve) => (releaseMount = resolve));
    const mounting = vi.spyOn(module, 'mount').mockImplementation(async (...args) => {
      await readyToMount;
      return mount(...args);
    });
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    bridge.onMessage!(hello());
    await vi.waitFor(() => expect(mounting).toHaveBeenCalledOnce());

    const suspend = message('lifecycle.suspend', {});
    try {
      bridge.onMessage!(suspend);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'lifecycle.suspend.ack', replyTo: suspend.id }),
      );
    } finally {
      releaseMount();
      (await pending).dispose();
    }
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.write' }));
  });

  it('holds simulation and checkpoint writes until the host resumes after startup', async () => {
    const pauses: boolean[] = [];
    const onPause = (event: Event) => pauses.push((event as CustomEvent<{ paused: boolean }>).detail.paused);
    window.addEventListener('gm-pause', onPause);
    const { module } = createCounterGame();
    const mount = module.mount;
    vi.spyOn(module, 'mount').mockImplementation(async (host, ...args) => {
      const instance = await mount(host, ...args);
      instance.pause = () => host.events.emit('checkpoint', {});
      return instance;
    });
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', {
        protocol: 1,
        capabilities: [],
        mode: 'play',
        build: 'draft',
        playerIndex: 0,
        startupHold: true,
      }),
    );
    const runtime = await pending;
    expect(runtime.clock.paused).toBe(true);
    expect(pauses).toEqual([true]);
    bridge.onMessage!(message('lifecycle.pause', {}));
    expect(pauses).toEqual([true]);
    const suspend = message('lifecycle.suspend', {});
    bridge.onMessage!(suspend);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'lifecycle.suspend.ack', replyTo: suspend.id }),
    );
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.write' }));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'ready',
        payload: expect.objectContaining({ startupHold: true }),
      }),
    );
    bridge.onMessage!(message('lifecycle.resume', {}));
    expect(runtime.clock.paused).toBe(false);
    expect(pauses).toEqual([true, false]);
    runtime.host.events.emit('checkpoint', {});
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'save.write', payload: expect.objectContaining({ reason: 'checkpoint' }) }),
    );
    bridge.onMessage!(message('lifecycle.suspend', {}));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'save.write', payload: expect.objectContaining({ reason: 'hidden' }) }),
    );
    window.removeEventListener('gm-pause', onPause);
    runtime.dispose();
  });

  it.each(['sync', 'async'])(
    'delivers %s startup restore between bridge ready and the shim first frame',
    async (mode) => {
      const { module, metrics } = createCounterGame();
      const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
      await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
      const start = hello();
      bridge.onMessage!({ ...start, payload: { ...start.payload, startupHold: true } });
      const runtime = await pending;
      type Save = ReturnType<typeof runtime.instance.serialize>;
      const save: Save = { saveSchemaVersion: 1, data: { counter: 42, entities: {}, players: [] } };
      let complete!: (snapshot: Save) => void;
      const restored = new Promise<Save>((resolve) => {
        complete = resolve;
      });
      const restore = runtime.instance.restore;
      const hydrate = (snapshot: Save) => {
        restore(snapshot);
        complete(snapshot);
      };
      if (mode === 'async') runtime.instance.restoreAsync = async (snapshot) => hydrate(snapshot);
      else vi.spyOn(runtime.instance, 'restore').mockImplementation(hydrate);
      const report = { ms: 10, fetchedBytes: 0, cachedBytes: 0, fetchedFiles: 0, cachedFiles: 0, persisted: null };
      const shim = createShimHostV1(runtime, {
        loadReport: () => report,
        startupRestore: { pending: restored, timeoutMs: 1000 },
      });
      expect(runtime.clock.paused).toBe(true);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'ready', payload: expect.objectContaining({ startupHold: true }) }),
      );
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
      if (shim.startupRestore?.kind !== 'pending') throw new Error('expected pending startup restore');
      const request = message('save.restore', save);
      bridge.onMessage!(request);
      await expect(shim.startupRestore.wait()).resolves.toEqual(save);
      await vi.waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored', replyTo: request.id })),
      );
      expect(metrics.restoreCalls).toEqual([save]);
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
      runtime.host.events.emit('checkpoint', {});
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'save.write', payload: expect.objectContaining({ reason: 'checkpoint' }) }),
      );

      bridge.onMessage!(message('lifecycle.resume', {}));
      const frame = document.createElement('div');
      document.body.append(frame);
      runtime.onFrame(() => {
        frame.textContent = String(runtime.instance.serialize().data.counter);
        shim.ready();
      });
      (runtime as RuntimeImpl<unknown, unknown>).render();
      expect(frame.textContent).toBe('42');
      expect(
        bridge.send.mock.calls
          .filter(([envelope]) => ['ready', 'save.restored', 'load.frame', 'load.done'].includes(envelope.t))
          .map(([envelope]) => envelope.t),
      ).toEqual(['ready', 'save.restored', 'load.frame', 'load.done']);
      shim.dispose();
      runtime.dispose();
    },
  );

  it('does not start the live frame loop during test trailer capture', async () => {
    const startLoop = vi.spyOn(RuntimeImpl.prototype, 'startLiveLoop');
    const state = window as Window & { __gmTrailerAudio?: unknown };
    state.__gmTrailerAudio = {};
    try {
      const { module } = createCounterGame();
      const pending = boot(module, { hostOrigin: 'https://app.test', build: 'test' });
      await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
      bridge.onMessage!(hello('test'));
      const runtime = await pending;
      expect(startLoop).not.toHaveBeenCalled();
      runtime.clock.advance(1000);
      expect(runtime.clock.tick).toBe(60);
      runtime.dispose();
    } finally {
      delete state.__gmTrailerAudio;
      startLoop.mockRestore();
    }
  });

  it('passes the placement prefab to editor projection', async () => {
    const { runtime } = await start();
    const project = vi.fn(() => [2, 3, 0] as [number, number, number]);
    runtime.instance.screenToWorld = project;
    bridge.onMessage!(message('editor.project', { x: 0.25, y: 0.75, prefab: 'scenery:tree' }));
    expect(project).toHaveBeenCalledWith(0.25, 0.75, 'scenery:tree');
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'editor.projected', payload: { position: [2, 3, 0] } }),
    );
    runtime.dispose();
  });

  it('answers a still request from a cached game frame even when saves are disabled', async () => {
    const snapshot = vi
      .spyOn(thumbnail, 'snapshotReportFrame')
      .mockResolvedValue({ close: vi.fn() } as unknown as ImageBitmap);
    vi.spyOn(reportEncoding, 'encodeReportFrame').mockResolvedValue({
      image: 'data:image/webp;base64,YWJj',
      fallback: false,
    });
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    document.body.append(canvas);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 200,
      bottom: 100,
      width: 200,
      height: 100,
    } as DOMRect);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255, 1, 0, 0, 255]) }),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,YWJj');
    const fixture = createCounterGame();
    const module = { ...fixture.module, manifest: { ...fixture.module.manifest, saves: false } };
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());
    const runtime = await pending;
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));

    bridge.onMessage!(message('capture.still', { offsetMs: 0 }));

    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'capture.frame',
          payload: { image: 'data:image/webp;base64,YWJj', fallback: false, capturedAt: expect.any(Number) },
          replyTo: expect.any(String),
        }),
      ),
    );
    expect(module.manifest.saves).toBe(false);
    runtime.dispose();
    canvas.remove();
  });

  it('answers still requests for a declared scenario without enabling saves', async () => {
    const snapshot = vi
      .spyOn(thumbnail, 'snapshotReportFrame')
      .mockResolvedValue({ close: vi.fn() } as unknown as ImageBitmap);
    vi.spyOn(reportEncoding, 'encodeReportFrame').mockResolvedValue({
      image: 'data:image/webp;base64,YWJj',
      fallback: false,
    });
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    document.body.append(canvas);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 200,
      bottom: 100,
      width: 200,
      height: 100,
    } as DOMRect);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255, 1, 0, 0, 255]) }),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,YWJj');
    const fixture = createCounterGame();
    fixture.module.scenarios = {
      debug: () => ({ saveSchemaVersion: 1, data: { counter: 0, entities: {}, players: [] } }),
    };
    window.history.replaceState({}, '', '/?scenario=debug');
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());
    const runtime = await pending;
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));

    bridge.onMessage!(message('capture.still', { offsetMs: 0 }));

    const ready = bridge.send.mock.calls.find(([envelope]) => envelope.t === 'ready')?.[0];
    expect(ready?.payload.manifest).toMatchObject({ saves: false, manualSaveSlots: false });
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'capture.frame',
          payload: { image: 'data:image/webp;base64,YWJj', fallback: false, capturedAt: expect.any(Number) },
        }),
      ),
    );
    runtime.dispose();
  });

  it('preserves the exported RuntimeImpl constructor positions', () => {
    type RuntimeParameters = ConstructorParameters<typeof RuntimeImpl>;

    expectTypeOf<RuntimeParameters[5]>().toEqualTypeOf<() => void>();
  });

  it('mounts from schema defaults and answers hello with ready marks', async () => {
    const { module, runtime } = await start();

    expect(runtime.instance.serialize().data).toMatchObject({ counter: 0, entities: {} });
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'ready',
        payload: expect.objectContaining({
          manifest: expect.objectContaining({ ...module.manifest, saveSchema: 1, migratesFrom: 0 }),
          marks: expect.any(Array),
          firstFrameSignal: true,
          reportCaptureAsync: true,
        }),
      }),
    );
    expect(runtime.hooks.marks[0]?.[0]).toBe('start');
    expect(runtime.hooks.marks.at(-1)?.[0]).toBe('frame0');
    expect(runtime.hooks.ready).toBe(true);
    runtime.dispose();
  });

  it('signals the first frame only when the game reports it ready', async () => {
    const { runtime } = await start();
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
    runtime.hooks.ready = false;
    runtime.hooks.ready = true;
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
    runtime.dispose();
  });

  it('does not signal on animation timing alone and signals an observed draw once', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const animation = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callbacks.push(callback);
      return callbacks.length;
    });
    const stopLoop = vi.spyOn(RuntimeImpl.prototype, 'startLiveLoop').mockImplementation(() => undefined);
    try {
      const { module } = createCounterGame();
      const pending = boot(module, { hostOrigin: 'https://app.test' });
      await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
      bridge.onMessage!(hello());
      const runtime = await pending;
      callbacks[0]!(0);
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
      window.dispatchEvent(new Event('ogm-observed-frame'));
      window.dispatchEvent(new Event('ogm-observed-frame'));
      expect(bridge.send.mock.calls.filter(([message]) => message.t === 'load.frame')).toHaveLength(1);
      runtime.dispose();
      window.dispatchEvent(new Event('ogm-observed-frame'));
      expect(bridge.send.mock.calls.filter(([message]) => message.t === 'load.frame')).toHaveLength(1);
    } finally {
      animation.mockRestore();
      stopLoop.mockRestore();
    }
  });

  it('keeps an observed draw hidden until asynchronous setup signals readiness', async () => {
    const synchronous = await start();
    window.dispatchEvent(new Event('ogm-observed-frame'));
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
    synchronous.runtime.dispose();
    bridge.send.mockClear();
    bridge.onMessage = undefined;
    const { runtime } = await start();
    runtime.hooks.ready = false;
    window.dispatchEvent(new Event('ogm-observed-frame'));
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
    runtime.hooks.ready = true;
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
    runtime.dispose();
  });

  it('detects a frame drawn during mount after the startup continuation', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const animation = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callbacks.push(callback);
      return callbacks.length;
    });
    const stopLoop = vi.spyOn(RuntimeImpl.prototype, 'startLiveLoop').mockImplementation(() => undefined);
    Reflect.set(window, '__ogmObservedFrame', true);
    try {
      const { module } = createCounterGame();
      const pending = boot(module, { hostOrigin: 'https://app.test' });
      await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
      bridge.onMessage!(hello());
      const runtime = await pending;
      callbacks[0]!(0);
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'load.frame' }));
      runtime.dispose();
    } finally {
      Reflect.deleteProperty(window, '__ogmObservedFrame');
      animation.mockRestore();
      stopLoop.mockRestore();
    }
  });

  // The host judges stored slots against the schema the running build reports, so ready carries the instance's own.
  it('reports the mounted instance save schema and only a migration it actually implements', async () => {
    const { module } = await start({ migrate: false });

    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'ready',
        payload: expect.objectContaining({ manifest: expect.objectContaining({ saveSchema: 1 }) }),
      }),
    );
    const ready = bridge.send.mock.calls.find(([envelope]) => envelope.t === 'ready')?.[0];
    expect(ready?.payload.manifest).not.toHaveProperty('migratesFrom');
    expect(module.manifest).not.toHaveProperty('saveSchema');
  });

  // A static manifest is only a hint: the running build corrects a declared migration it does not implement.
  it('drops a manifest migration the mounted build cannot implement', async () => {
    const fixture = createCounterGame({ migrate: false });
    const declared = { ...fixture.module.manifest, saveSchema: 4, migratesFrom: 3 };

    const pending = boot({ ...fixture.module, manifest: declared }, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello('draft'));
    await pending;

    const ready = bridge.send.mock.calls.find(([envelope]) => envelope.t === 'ready')?.[0];
    expect(ready?.payload.manifest).toEqual(expect.objectContaining({ saveSchema: 1 }));
    expect(ready?.payload.manifest).not.toHaveProperty('migratesFrom');
    expect(declared).toMatchObject({ saveSchema: 4, migratesFrom: 3 });
  });

  it('uses the build manifest host origin when the caller does not provide one', async () => {
    const fixture = createCounterGame();
    fixture.module.manifest.hostOrigin = 'https://HOST-A.example.test:443';

    const pending = boot(fixture.module, { headless: true });
    const handled = pending.catch((error: unknown) => error);

    expect(bridge.hostOrigin).toBe('https://host-a.example.test');
    bridge.onMessage!(hello());
    expect(await handled).toBeInstanceOf(RuntimeImpl);
  });

  it('exposes the game bridge sender for load messages', async () => {
    const { runtime } = await start();
    bridge.send.mockClear();

    runtime.send('load.progress', { phase: 'ready', loaded: 4, total: 8, cachedBytes: 0 });

    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'load.progress',
        payload: { phase: 'ready', loaded: 4, total: 8, cachedBytes: 0 },
      }),
    );
  });

  it('applies valid designs once and returns the same revision', async () => {
    const { metrics } = await start();
    bridge.onMessage!(
      message('design.apply', {
        rev: 5,
        doc: { speed: 9, entities: {} },
        patches: [{ op: 'replace', path: ['speed'], value: 9 }],
      }),
    );

    await vi.waitFor(() => expect(metrics.applyCalls).toBe(1));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'design.applied', payload: { rev: 5, result: 'live' } }),
    );

    bridge.onMessage!(message('design.apply', { rev: 6, doc: { speed: 99 }, patches: [] }));
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'error' })));
    expect(metrics.applyCalls).toBe(1);
  });

  it('restores the last save and reports a throwing design application', async () => {
    const { metrics, runtime } = await start();
    const applyDesign = runtime.instance.applyDesign.bind(runtime.instance);
    let throwAfterApply = true;
    runtime.instance.applyDesign = (design, patches) => {
      const result = applyDesign(design, patches);
      if (!throwAfterApply) return result;
      throwAfterApply = false;
      throw new Error('design exploded');
    };

    bridge.onMessage!(
      message('design.apply', {
        rev: 7,
        doc: { speed: 2, entities: {} },
        patches: [{ op: 'replace', path: ['speed'], value: 2 }],
      }),
    );

    await vi.waitFor(() => expect(metrics.restoreCalls).toHaveLength(1));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        replyTo: expect.any(String),
        payload: expect.objectContaining({ code: 'apply_failed', message: 'Error: design exploded' }),
      }),
    );
    runtime.hooks.inject({ playerIndex: 0, tick: 0, source: 'keyboard', actions: { go: true } });
    runtime.hooks.advanceTime(17);
    expect(runtime.instance.serialize().data.counter).toBe(1);
  });

  // A watcher's Follow/Free toggle must reach the game's camera, and a game without camera modes must say so.
  it('routes editor.camera to setCamera and reports unsupported games', async () => {
    const { runtime } = await start();
    const setCamera = vi.fn();
    runtime.instance.setCamera = setCamera;
    bridge.onMessage!(message('editor.camera', { mode: 'free' }));
    bridge.onMessage!(message('editor.camera', { mode: 'follow', target: 'player_1' }));
    expect(setCamera.mock.calls).toEqual([
      ['free', undefined],
      ['follow', 'player_1'],
    ]);

    delete runtime.instance.setCamera;
    const unsupported = message('editor.camera', { mode: 'free' });
    bridge.onMessage!(unsupported);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        replyTo: unsupported.id,
        payload: expect.objectContaining({ code: 'unsupported' }),
      }),
    );
  });

  it('uses the compiled build kind instead of the host claim', async () => {
    const { runtime } = await start({ helloBuild: 'published' });

    expect(runtime.build).toBe('draft');
  });

  it('migrates supported saves and rejects unsupported versions', async () => {
    const migrated = await start();
    bridge.onMessage!(
      message('save.restore', { saveSchemaVersion: 0, data: { counter: 4 }, thumbnail: 'data:image/webp;base64,YWJj' }),
    );
    await vi.waitFor(() => expect(migrated.metrics.restoreCalls).toHaveLength(1));
    expect(migrated.metrics.restoreCalls[0]?.saveSchemaVersion).toBe(1);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'save.write',
        payload: expect.objectContaining({ reason: 'migration', thumbnail: 'data:image/webp;base64,YWJj' }),
      }),
    );
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored' }));

    bridge.send.mockClear();
    const unsupported = await start({ migrate: false });
    bridge.onMessage!(message('save.restore', { saveSchemaVersion: 0, data: { counter: 4 } }));
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'save_unsupported' }) }),
      ),
    );
    expect(unsupported.metrics.restoreCalls).toHaveLength(0);
  });

  it('does not call migrate for a save two schemas behind', async () => {
    const { metrics, runtime } = await start();
    runtime.instance.serialize = () => ({ saveSchemaVersion: 2, data: { counter: 0, entities: {}, players: [] } });
    runtime.instance.migrate = vi.fn(runtime.instance.migrate);
    bridge.onMessage!(message('save.restore', { saveSchemaVersion: 0, data: { counter: 4 } }));

    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'save_unsupported' }) }),
      ),
    );
    expect(runtime.instance.migrate).not.toHaveBeenCalled();
    expect(metrics.restoreCalls).toHaveLength(0);
  });

  it('dispatches a migration write when the game upgrades the save in place', async () => {
    const { runtime } = await start();
    try {
      const data = { ...runtime.instance.serialize().data, counter: 4 };
      runtime.instance.migrate = (save) => Object.assign(save, { saveSchemaVersion: 1, data });
      const request = message('save.restore', { saveSchemaVersion: 0, data: { counter: 4 } });

      bridge.onMessage!(request);

      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'save.write', payload: { saveSchemaVersion: 1, data, reason: 'migration' } }),
      );
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored', replyTo: request.id }));
    } finally {
      runtime.dispose();
    }
  });

  it('restores a private startup save without its thumbnail and allows suspend before resume', async () => {
    const { module } = createCounterGame();
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', {
        ...hello('published').payload,
        mode: 'play',
        capabilities: [OWNED_DATA_PLAY],
        startupHold: true,
      }),
    );
    const runtime = await pending;
    try {
      const earlySuspend = message('lifecycle.suspend', {});
      bridge.onMessage!(earlySuspend);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'lifecycle.suspend.ack', replyTo: earlySuspend.id }),
      );
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.write' }));

      const request = message('save.restore', {
        saveSchemaVersion: 0,
        data: { counter: 42 },
        thumbnail: 'data:image/webp;base64,YWJj',
      });
      bridge.onMessage!(request);
      const save = { saveSchemaVersion: 1, data: { counter: 42, entities: {}, players: [] } };
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'save.restored', replyTo: request.id, payload: { save } }),
      );
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'save.write', payload: { ...save, reason: 'migration' } }),
      );

      expect(runtime.clock.paused).toBe(true);
      bridge.onMessage!(message('lifecycle.suspend', {}));
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'save.write', payload: { ...save, reason: 'hidden' } }),
      );
    } finally {
      runtime.dispose();
    }
  });

  it.each(['sync', 'async'])('rejects a %s migration that did not return the active save schema', async (mode) => {
    const { metrics, runtime } = await start();
    try {
      const current = runtime.instance.serialize();
      const migrate = () => ({ saveSchemaVersion: 0, data: { ...current.data, counter: 8 } });
      if (mode === 'async') runtime.instance.migrateAsync = async () => migrate();
      else runtime.instance.migrate = migrate;
      const request = message('save.restore', { saveSchemaVersion: 0, data: { counter: 4 } });

      bridge.onMessage!(request);

      await vi.waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            t: 'error',
            replyTo: request.id,
            payload: expect.objectContaining({
              code: mode === 'async' ? 'save_restore_failed' : 'save_unsupported',
              message: expect.stringContaining('expected 1'),
            }),
          }),
        ),
      );
      expect(metrics.restoreCalls).toHaveLength(0);
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.write' }));
    } finally {
      runtime.dispose();
    }
  });

  it('fans input, viewport, settings, lifecycle, and checkpoint saves through the runtime', async () => {
    const { metrics, runtime } = await start();
    const frame = { playerIndex: 0, tick: 0, source: 'keyboard' as const, actions: { go: true } };

    bridge.onMessage!(
      message('viewport', {
        w: 640,
        h: 360,
        dpr: 2,
        orientation: 'landscape',
        safe: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
    );
    bridge.onMessage!(message('settings', { mute: false, volume: 0.5, textScale: 1, reduceMotion: false }));
    bridge.onMessage!(message('input.frame', frame));
    runtime.hooks.advanceTime(17);

    expect(metrics.lastViewport).toMatchObject({ w: 640, h: 360 });
    expect(metrics.lastSettings).toMatchObject({ volume: 0.5 });
    expect(runtime.instance.serialize().data.counter).toBe(1);

    bridge.onMessage!(message('lifecycle.pause', {}));
    runtime.hooks.advanceTime(1000);
    expect(runtime.clock.tick).toBe(1);
    bridge.onMessage!(message('lifecycle.resume', {}));
    bridge.onMessage!(message('mode.set', { mode: 'play' }));
    expect(runtime.mode).toBe('play');

    runtime.host.events.emit('checkpoint', { reason: 'test' });
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'event' }));
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.write' }));
  });

  it('pauses and resumes the game lifecycle for network pauses', async () => {
    const { runtime } = await start();
    const pause = vi.spyOn(runtime.instance, 'pause');
    const resume = vi.spyOn(runtime.instance, 'resume');
    bridge.onMessage!(message('net.pause', {}));
    expect(runtime.clock.paused).toBe(true);
    expect(pause).toHaveBeenCalledOnce();
    bridge.onMessage!(message('net.resume', {}));
    expect(runtime.clock.paused).toBe(false);
    expect(resume).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('releases a network pause when the room detaches', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(undefined);
    const { runtime } = await start();
    const resume = vi.spyOn(runtime.instance, 'resume');
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    bridge.onMessage!(message('net.pause', {}));
    expect(runtime.clock.paused).toBe(true);
    bridge.onMessage!(message('net.room.detached', {}));
    expect(runtime.clock.paused).toBe(false);
    expect(resume).toHaveBeenCalledOnce();
    now = 6_000;
    (runtime as RuntimeImpl<unknown, unknown>).render();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    runtime.dispose();
  });

  it('keeps the game paused until both lifecycle and network pauses end', async () => {
    const { runtime } = await start();
    const pause = vi.spyOn(runtime.instance, 'pause');
    const resume = vi.spyOn(runtime.instance, 'resume');
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('net.pause', {}));
    bridge.onMessage!(message('lifecycle.resume', {}));
    expect(runtime.clock.paused).toBe(true);
    expect(resume).not.toHaveBeenCalled();
    bridge.onMessage!(message('net.resume', {}));
    expect(runtime.clock.paused).toBe(false);
    expect(pause).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it.each(['lifecycle-first', 'network-first'] as const)(
    'delivers the menu return after both holds clear (%s)',
    async (order) => {
      const listener = vi.fn();
      window.addEventListener('gm-menu-resume', listener);
      const { runtime } = await start();
      bridge.onMessage!(message('lifecycle.pause', {}));
      bridge.onMessage!(message('net.pause', {}));
      bridge.onMessage!(message('navigation.menuResume', {}));
      bridge.onMessage!(message(order === 'lifecycle-first' ? 'lifecycle.resume' : 'net.resume', {}));
      expect(listener).not.toHaveBeenCalled();
      bridge.onMessage!(message(order === 'lifecycle-first' ? 'net.resume' : 'lifecycle.resume', {}));
      expect(listener).toHaveBeenCalledOnce();
      window.removeEventListener('gm-menu-resume', listener);
      runtime.dispose();
    },
  );

  it('defers menu return while a future network pause is preparing', async () => {
    const listener = vi.fn();
    window.addEventListener('gm-menu-resume', listener);
    const { runtime } = await start();
    bridge.onMessage!(message('net.pause.prepare', { epoch: 'epoch', tick: 2 }));
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('navigation.menuResume', {}));
    bridge.onMessage!(message('lifecycle.resume', {}));
    expect(listener).not.toHaveBeenCalled();
    runtime.hooks.advanceTime(40);
    bridge.onMessage!(message('net.resume', {}));
    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener('gm-menu-resume', listener);
    runtime.dispose();
  });

  it('stops two simulations at the same future pause tick despite delayed delivery', async () => {
    const first = await start();
    const sendFirst = bridge.onMessage!;
    const second = await start();
    const sendSecond = bridge.onMessage!;
    const input = { playerIndex: 0, tick: 0, source: 'keyboard' as const, actions: { go: true } };
    sendFirst(message('input.frame', input));
    sendSecond(message('input.frame', input));
    first.runtime.hooks.advanceTime(17);
    second.runtime.hooks.advanceTime(17);
    sendFirst(message('net.pause.prepare', { epoch: 'epoch', tick: 6 }));
    sendFirst(message('lifecycle.pause', {}));
    for (let i = 0; i < 4; i += 1) {
      sendSecond(message('input.frame', input));
      second.runtime.hooks.advanceTime(17);
    }
    sendSecond(message('net.pause.prepare', { epoch: 'epoch', tick: 6 }));
    sendSecond(message('lifecycle.pause', {}));
    for (let i = 0; i < 5; i += 1) {
      sendFirst(message('input.frame', input));
      first.runtime.hooks.advanceTime(17);
    }
    sendSecond(message('input.frame', input));
    second.runtime.hooks.advanceTime(17);
    expect(first.runtime.clock.tick).toBe(6);
    expect(second.runtime.clock.tick).toBe(first.runtime.clock.tick);
    expect(second.runtime.instance.serialize().data.counter).toBe(first.runtime.instance.serialize().data.counter);
    expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'net.pause.ack')).toHaveLength(2);
    first.runtime.dispose();
    second.runtime.dispose();
  });

  it('reports a missed pause boundary instead of acknowledging a divergent tick', async () => {
    const { runtime } = await start();
    runtime.hooks.advanceTime(100);
    bridge.onMessage!(message('net.pause.prepare', { epoch: 'epoch', tick: 1 }));
    expect(runtime.clock.paused).toBe(true);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'net.pause.late', payload: { epoch: 'epoch', tick: 1 } }),
    );
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'net.pause.ack' }));
    runtime.dispose();
  });

  it('reports the actual simulation tick for a match pause probe', async () => {
    const { runtime } = await start();
    runtime.hooks.advanceTime(100);
    bridge.onMessage!(message('net.pause.probe', { epoch: 'epoch' }));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'net.pause.position', payload: { epoch: 'epoch', tick: runtime.clock.tick } }),
    );
    runtime.dispose();
  });

  it('reaches the pause boundary if the overlay pause arrives before the preparation', async () => {
    const { runtime } = await start();
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('net.pause.prepare', { epoch: 'epoch', tick: 2 }));
    runtime.hooks.advanceTime(40);
    expect(runtime.clock.tick).toBe(2);
    expect(runtime.clock.paused).toBe(true);
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'net.pause.ack' }));
    runtime.dispose();
  });

  it('does not replay host input received while paused', async () => {
    const { runtime } = await start();
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'keyboard', actions: { go: true } }));
    bridge.onMessage!(message('lifecycle.resume', {}));
    runtime.hooks.advanceTime(17);
    expect(runtime.instance.serialize().data.counter).toBe(0);
    runtime.dispose();
  });

  it('defers network recovery until the game resumes', async () => {
    const { runtime } = await start();
    const handler = vi.spyOn(runtime as RuntimeImpl<unknown, unknown>, 'handleNet');
    bridge.onMessage!(message('lifecycle.pause', {}));
    const recovery = { epoch: 'epoch', scope: 'shared' as const, tick: 1 };
    bridge.onMessage!(message('net.recovery', recovery));
    expect(handler).not.toHaveBeenCalledWith('net.recovery', recovery);
    bridge.onMessage!(message('lifecycle.resume', {}));
    expect(handler).toHaveBeenCalledWith('net.recovery', recovery);
    runtime.dispose();
  });

  it('does not advance network interpolation while the game is paused', async () => {
    const { runtime } = await start();
    const controller = Reflect.get(runtime, 'netController') as { render(): void };
    const render = vi.spyOn(controller, 'render');
    bridge.onMessage!(message('lifecycle.pause', {}));
    (runtime as RuntimeImpl<unknown, unknown>).render();
    expect(render).not.toHaveBeenCalled();
    bridge.onMessage!(message('lifecycle.resume', {}));
    (runtime as RuntimeImpl<unknown, unknown>).render();
    expect(render).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('discards input queued immediately before a pause', async () => {
    const { runtime } = await start();
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'keyboard', actions: { go: true } }));
    bridge.onMessage!(message('lifecycle.pause', {}));
    bridge.onMessage!(message('lifecycle.resume', {}));
    runtime.hooks.advanceTime(17);
    expect(runtime.instance.serialize().data.counter).toBe(0);
    runtime.dispose();
  });

  it('keeps a network pause until the shared resume time', async () => {
    const { runtime } = await start();
    vi.useFakeTimers();
    try {
      bridge.onMessage!(message('net.pause', {}));
      bridge.onMessage!(message('net.resume', { at: Date.now() + 3000 }));
      vi.advanceTimersByTime(2999);
      expect(runtime.clock.paused).toBe(true);
      vi.advanceTimersByTime(1);
      expect(runtime.clock.paused).toBe(false);
    } finally {
      runtime.dispose();
      vi.useRealTimers();
    }
  });

  it('cancels a scheduled resume when the network pauses again', async () => {
    const { runtime } = await start();
    vi.useFakeTimers();
    try {
      bridge.onMessage!(message('net.pause', {}));
      bridge.onMessage!(message('net.resume', { at: Date.now() + 3000 }));
      bridge.onMessage!(message('net.pause', {}));
      vi.advanceTimersByTime(3000);
      expect(runtime.clock.paused).toBe(true);
    } finally {
      runtime.dispose();
      vi.useRealTimers();
    }
  });

  it('samples held canvas input on each fixed step and forwards raw host hotkeys', async () => {
    const { runtime } = await start();
    const canvas = document.createElement('canvas');
    runtime.attachInput({
      canvas,
      mapping: {
        keyboard: { KeyG: 'go', Escape: 'host.pause' },
        touch: 'stick',
        gamepad: {},
        pointerLock: false,
      },
    });

    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG' }));
    runtime.hooks.advanceTime(34);
    expect(runtime.instance.serialize().data.counter).toBe(2);

    canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyG' }));
    runtime.hooks.advanceTime(17);
    expect(runtime.instance.serialize().data.counter).toBe(2);

    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'input.rawKey', payload: { code: 'Escape', down: true } }),
    );
  });

  it('applies host keyboard bindings to the runtime input', async () => {
    const { runtime } = await start();
    const canvas = document.createElement('canvas');
    const input = runtime.attachInput({
      canvas,
      mapping: { keyboard: { KeyG: 'go' }, touch: 'stick', gamepad: {}, pointerLock: false },
    });
    bridge.onMessage!(
      message('settings', {
        mute: false,
        volume: 1,
        textScale: 1,
        reduceMotion: false,
        keyboardBindings: { KeyJ: 'go' },
      }),
    );
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ' }));
    expect(input.sample(1)[0]!.actions).toEqual({ go: true });
    bridge.onMessage!(
      message('settings', {
        mute: false,
        volume: 0.5,
        textScale: 1,
        reduceMotion: false,
        keyboardBindings: { KeyJ: 'go' },
      }),
    );
    expect(input.sample(2)[0]!.actions).toEqual({ go: true });
    runtime.dispose();
  });

  it('owns host net input and post-step snapshots through Runtime.net', async () => {
    const { runtime } = await start();
    const received = vi.fn();
    runtime.net.onInput(received);
    bridge.onMessage!(
      message('net.players', {
        local: 0,
        players: [
          { playerIndex: 0, name: 'Host', connected: true },
          { playerIndex: 1, name: 'Peer', connected: true },
        ],
      }),
    );
    bridge.onMessage!(message('net.role', { role: 'host' }));
    bridge.send.mockClear();
    bridge.onMessage!(message('net.input', { f: { playerIndex: 1, seq: 1, tick: 1, axes: [], buttons: 1 } }));
    runtime.hooks.advanceTime(3_000);

    expect(received).toHaveBeenCalledWith(1, expect.objectContaining({ source: 'network', actions: { go: true } }));
    expect(runtime.instance.serialize().data.counter).toBe(1);
    expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'net.snapshot')).toHaveLength(60);
    expect(bridge.send.mock.calls.some(([envelope]) => envelope.t === 'net.input')).toBe(false);
    expect(runtime.hooks.renderGameToText()).toMatchObject({
      players: [{ playerIndex: 0 }, { playerIndex: 1 }],
      net: { role: 'host', localPlayerIndex: 0, players: [0, 1] },
    });
  });

  it('sends peer input without advancing gameplay simulation', async () => {
    const { runtime } = await start();
    bridge.onMessage!(
      message('net.players', {
        local: 1,
        players: [
          { playerIndex: 0, name: 'Host', connected: true },
          { playerIndex: 1, name: 'Peer', connected: true },
        ],
      }),
    );
    bridge.onMessage!(message('net.role', { role: 'peer' }));
    bridge.send.mockClear();

    runtime.hooks.inject({ playerIndex: 1, tick: 1, source: 'keyboard', actions: { go: true } });
    runtime.hooks.advanceTime(17);

    expect(runtime.instance.serialize().data.counter).toBe(0);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'net.input', payload: { f: expect.objectContaining({ buttons: 1 }) } }),
    );
    expect(bridge.send.mock.calls.some(([envelope]) => envelope.t === 'net.snapshot')).toBe(false);
  });

  // Templates and three/physics drive gameplay through Runtime.onStep; its signature and host/solo
  // behavior must stay what it was when it delegated to clock.onStep. Only peers skip it (no local sim).
  it('keeps Runtime.onStep firing with merged frames on solo/host and only silences it on peers', async () => {
    const { runtime } = await start();
    const step = vi.fn();
    const stop = runtime.onStep(step);

    runtime.hooks.inject({ playerIndex: 0, tick: 1, source: 'keyboard', actions: { go: true } });
    runtime.hooks.advanceTime(17);
    expect(step).toHaveBeenCalledTimes(1);
    expect(step).toHaveBeenCalledWith(1 / 60, [expect.objectContaining({ actions: { go: true } })]);

    bridge.onMessage!(
      message('net.players', {
        local: 1,
        players: [
          { playerIndex: 0, name: 'Host', connected: true },
          { playerIndex: 1, name: 'Peer', connected: true },
        ],
      }),
    );
    bridge.onMessage!(message('net.role', { role: 'peer' }));
    runtime.hooks.advanceTime(17);
    expect(step).toHaveBeenCalledTimes(1);

    bridge.onMessage!(message('net.role', { role: 'host' }));
    runtime.hooks.advanceTime(17);
    expect(step).toHaveBeenCalledTimes(2);
    stop();
    runtime.hooks.advanceTime(17);
    expect(step).toHaveBeenCalledTimes(2);
  });

  it('keeps default single-player net traffic-free over six hundred ticks', async () => {
    const { runtime } = await start();
    bridge.send.mockClear();

    runtime.hooks.advanceTime(10_000);

    expect(runtime.net.role).toBe('host');
    expect(runtime.net.players).toHaveLength(1);
    expect(runtime.hooks.renderGameToText()).toMatchObject({
      net: { role: 'host', localPlayerIndex: 0, players: [0] },
    });
    expect(bridge.send.mock.calls.some(([envelope]) => String(envelope.t).startsWith('net.'))).toBe(false);
    expect(runtime.hooks.renderInfo()).toMatchObject({
      net: { dropped: 0, eventGaps: 0, outOfOrderSnapshots: 0, stalls: 0, oversized: 0 },
    });
  });

  it('replays recorded merged frames without current held input leaking into history', async () => {
    const { runtime } = await start();
    const canvas = document.createElement('canvas');
    runtime.attachInput({
      canvas,
      mapping: {
        keyboard: { KeyG: 'go' },
        touch: 'stick',
        gamepad: {},
        pointerLock: false,
      },
    });

    runtime.hooks.advanceTime(17);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG' }));
    runtime.hooks.advanceTime(17);
    expect(runtime.instance.serialize().data.counter).toBe(1);

    runtime.hooks.renderAt(17);
    expect(runtime.instance.serialize().data.counter).toBe(0);
  });

  it('refuses a published build forced into test mode by the URL', async () => {
    history.replaceState({}, '', '?build=test');
    const fixture = createCounterGame();
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', build: 'published', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());

    await expect(pending).rejects.toThrow('published build');
    history.replaceState({}, '', '/');
  });

  it('rejects a mismatched host protocol before mounting', async () => {
    const fixture = createCounterGame();
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(message('hello', { ...hello().payload, protocol: 2 }));

    await expect(pending).rejects.toThrow('unsupported host protocol 2');
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'protocol_mismatch' }) }),
    );
  });

  it('fails before ready when the module has no default design', async () => {
    const fixture = createCounterGame();
    fixture.module.designSchema = z.object({
      speed: z.number(),
      entities: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
    });
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());

    await expect(pending).rejects.toThrow();
    expect(bridge.close).toHaveBeenCalledOnce();
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'boot_failed' }) }),
    );
  });

  it('disposes a mounted game when later boot initialization fails', async () => {
    const fixture = createCounterGame();
    const mount = fixture.module.mount.bind(fixture.module);
    fixture.module.mount = async (...args) => {
      const instance = await mount(...args);
      instance.serialize = () => {
        throw new Error('serialize failed');
      };
      return instance;
    };
    const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(hello());

    await expect(pending).rejects.toThrow('serialize failed');
    expect(fixture.metrics.disposed).toBe(1);
    expect(bridge.close).toHaveBeenCalledOnce();
  });

  it('finishes SDK cleanup when the game disposer throws', async () => {
    const { runtime } = await start();
    expect(window.__gm).toBeDefined();
    runtime.instance.dispose = () => {
      throw new Error('dispose failed');
    };

    expect(() => runtime.dispose()).toThrow('dispose failed');
    expect(window.__gm).toBeUndefined();
    expect(bridge.close).toHaveBeenCalledOnce();
  });
});
