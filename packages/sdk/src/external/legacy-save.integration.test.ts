import { envelope, gameManifestSchema, gameToHostSchema, type Envelope, type SaveData } from '@ogm/contracts';
import { openHostBridge } from '@ogm/iframe-bridge';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createExternalShim } from '../shim-core/external.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { bridgeWindows } from './boot-integration-fixture.js';
import { bootExternalGame } from './boot.js';

const incoming = z.union([
  envelope('hello', z.looseObject({ protocol: z.number().int().min(1), manifest: gameManifestSchema })),
  gameToHostSchema,
]);

function fixtureSave(get: () => string | null, set: (value: string | null) => void) {
  let safe = true;
  return {
    saveSchemaVersion: 1,
    allowRunningRestore: true,
    empty: () => ({ saveSchemaVersion: 1, data: null }),
    capture: () => ({ saveSchemaVersion: 1, data: get() }),
    restore(snapshot: SaveData<unknown>) {
      if (snapshot.data === 'FAIL') {
        safe = false;
        throw new Error('rollback failed');
      }
      if (snapshot.saveSchemaVersion !== 1 || (snapshot.data !== null && typeof snapshot.data !== 'string')) {
        throw new Error('Invalid SRAM');
      }
      set(snapshot.data);
    },
    canCapture: () => safe,
    isSafe: () => safe,
    dispose: vi.fn(),
  };
}

async function expectUnsafeRestore(
  host: ReturnType<typeof openHostBridge>,
  runtime: Awaited<ReturnType<typeof bootExternalGame>>,
  setPaused: ReturnType<typeof vi.fn>,
) {
  setPaused.mockClear();
  const unsafe = await host.request({
    v: 1,
    id: 'unsafe-sram',
    t: 'save.restore',
    payload: { saveSchemaVersion: 1, data: 'FAIL' },
  });
  expect(unsafe).toMatchObject({ t: 'error', payload: { code: 'save_restore_failed' } });
  expect(runtime.instance.canSaveNow?.()).toBe(false);
  host.send({ v: 1, id: 'resume-unsafe', t: 'lifecycle.resume', payload: {} });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(setPaused).toHaveBeenCalledWith(true);
  expect(setPaused).not.toHaveBeenCalledWith(false);
}

it('restores and captures version-1 SRAM through the existing hosted shim session', async () => {
  const { hostWindow, gameWindow } = bridgeWindows();
  const messages: Envelope<string, unknown>[] = [];
  vi.stubGlobal('window', hostWindow);
  const host = openHostBridge({ contentWindow: gameWindow } as unknown as HTMLIFrameElement, {
    gameOrigin: 'https://games.test',
    validate: (raw) => {
      const parsed = incoming.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    onMessage: (message) => messages.push(message),
    hello: {
      v: 1,
      id: 'hello-sram',
      t: 'hello',
      payload: { protocol: 1, capabilities: [], mode: 'play', build: 'test', playerIndex: 0, startupHold: true },
    },
  });
  void host.ready.catch(() => undefined);
  vi.stubGlobal('window', gameWindow);
  vi.stubGlobal('Event', gameWindow.Event);
  vi.stubGlobal('CustomEvent', gameWindow.CustomEvent);
  let sram: string | null = null;
  const starts: (string | null | undefined)[] = [];
  const setPaused = vi.fn();
  const save = fixtureSave(
    () => sram,
    (next) => (sram = next),
  );
  const adapter = createExternalShim<string | null>({
    actions: [],
    save,
    waitForCheckpoint: true,
    start(_context, shim, checkpoint) {
      starts.push(shim.startupRestore?.kind === 'available' ? shim.startupRestore.save.data : undefined);
      shim.ready();
      checkpoint();
      return { runtime: { setPaused, dispose() {} } };
    },
  });
  let runtime: Awaited<ReturnType<typeof bootExternalGame>> | undefined;
  try {
    runtime = await bootExternalGame({
      manifest: { ...createCounterGame().module.manifest, inputs: { actions: {} }, saves: true },
      build: 'test',
      hostOrigin: 'https://app.test',
      adapter,
    });
    await host.ready;
    expect(starts).toEqual([]);
    const restored = await host.request({
      v: 1,
      id: 'restore-sram',
      t: 'save.restore',
      payload: { saveSchemaVersion: 1, data: 'AQIDBA==' },
    });
    expect(restored.t).toBe('save.restored');
    expect(starts).toEqual([]);
    host.send({ v: 1, id: 'resume-sram', t: 'lifecycle.resume', payload: {} });
    await vi.waitFor(() => expect(starts).toEqual(['AQIDBA==']));
    await vi.waitFor(() => expect(messages.some(({ t }) => t === 'load.frame')).toBe(true));
    sram = 'BQYHCA==';
    const captured = await host.request<Envelope<string, { save: SaveData<unknown> }>>({
      v: 1,
      id: 'capture-sram',
      t: 'save.capture',
      payload: {},
    });
    expect(captured).toMatchObject({
      t: 'save.captured',
      payload: { save: { saveSchemaVersion: 1, data: 'BQYHCA==' } },
    });
    const rejected = await host.request({
      v: 1,
      id: 'reject-sram',
      t: 'save.restore',
      payload: { saveSchemaVersion: 1, data: { invalid: true } },
    });
    expect(rejected).toMatchObject({ t: 'error', payload: { code: 'save_restore_failed' } });
    expect(sram).toBe('BQYHCA==');
    const late = await host.request({
      v: 1,
      id: 'late-sram',
      t: 'save.restore',
      payload: { saveSchemaVersion: 1, data: 'CQo=' },
    });
    expect(late.t).toBe('save.restored');
    expect(sram).toBe('CQo=');
    await expectUnsafeRestore(host, runtime, setPaused);
  } finally {
    runtime?.dispose();
    host.close();
    hostWindow.close();
    gameWindow.close();
    vi.unstubAllGlobals();
  }
  expect(save.dispose).toHaveBeenCalledOnce();
});
