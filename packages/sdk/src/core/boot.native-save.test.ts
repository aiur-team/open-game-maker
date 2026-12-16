import type { Envelope, HostToGame } from '@ogm/contracts';
import { BRIDGE_MAX_BYTES } from '@ogm/contracts/bridge';
import { OWNED_DATA_PLAY } from '@ogm/contracts/owned-data';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { boot } from './boot.js';
import { RuntimeImpl } from './runtime.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import * as thumbnail from '../saves/thumbnail.js';

const bridge = vi.hoisted(() => ({
  close: vi.fn(),
  hostOrigin: undefined as string | undefined,
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));

vi.mock('@ogm/iframe-bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/iframe-bridge')>()),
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

async function start(
  options: {
    helloBuild?: 'draft' | 'test' | 'published';
    migrate?: boolean;
    manualSaveSlots?: boolean;
    startupHold?: true;
  } = {},
) {
  const fixture = createCounterGame(options);
  if (options.manualSaveSlots) fixture.module.manifest = { ...fixture.module.manifest, manualSaveSlots: true };
  const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  const greeting = hello(options.helloBuild);
  bridge.onMessage!({ ...greeting, payload: { ...greeting.payload, startupHold: options.startupHold } });
  return { ...fixture, runtime: await pending };
}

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

it.each(['sync', 'async'])(
  'signals %s startup restoration once with the applied save before resuming',
  async (mode) => {
    const { runtime } = await start({ startupHold: true });
    const save = { saveSchemaVersion: 1, data: { counter: 42, entities: {}, players: [] } };
    const request = message('save.restore', { saveSchemaVersion: 0, data: { counter: 42 } });
    const onStartupRestored = vi.fn(() => ({
      save: runtime.instance.serialize(),
      paused: runtime.clock.paused,
      acknowledged: bridge.send.mock.calls.some(([envelope]) => envelope.replyTo === request.id),
    }));
    runtime.instance.onStartupRestored = onStartupRestored;
    let releaseHydration!: () => void;
    if (mode === 'async') {
      runtime.instance.restoreAsync = async (snapshot) => {
        await new Promise<void>((resolve) => {
          releaseHydration = resolve;
        });
        runtime.instance.restore(snapshot);
      };
    }
    try {
      const invalid = message('save.restore', { saveSchemaVersion: 2, data: {} });
      bridge.onMessage!(invalid);
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'error', replyTo: invalid.id }));
      expect(onStartupRestored).not.toHaveBeenCalled();

      bridge.onMessage!(request);
      if (mode === 'async') {
        await vi.waitFor(() => expect(releaseHydration).toBeTypeOf('function'));
        expect(onStartupRestored).not.toHaveBeenCalled();
        releaseHydration();
      }
      await vi.waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored', replyTo: request.id })),
      );
      expect(onStartupRestored).toHaveBeenCalledExactlyOnceWith(save);
      expect(onStartupRestored).toHaveReturnedWith({ save, paused: true, acknowledged: false });

      delete runtime.instance.restoreAsync;
      const manualSave = { ...save, data: { ...save.data, counter: 43 } };
      const manual = message('save.restore', manualSave);
      bridge.onMessage!(manual);
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored', replyTo: manual.id }));
      expect(runtime.instance.serialize()).toEqual(manualSave);
      expect(onStartupRestored).toHaveBeenCalledOnce();
    } finally {
      runtime.dispose();
    }
  },
);

describe('native save coordination', () => {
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
});

describe('private native saves', () => {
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
      const request = message('save.capture', gameThumbnail ? { forAutoSave: true } : {});
      bridge.onMessage!(request);
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'save.captured',
          replyTo: request.id,
          payload: gameThumbnail ? { save, autoSaveReady: true } : { save },
        }),
      );
      expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'error', replyTo: request.id }));
      expect(fallback).not.toHaveBeenCalled();
      expect(saveCache).not.toHaveBeenCalled();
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
});

describe('native save recovery', () => {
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
});

describe('native save delivery', () => {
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
});
