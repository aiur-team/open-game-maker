import { envelope, gameManifestSchema, gameToHostSchema, type Envelope } from '@ogm/contracts';
import { openHostBridge } from '@ogm/iframe-bridge';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bootExternalGame, createExternalStorage } from '../external/index.js';
import { bridgeWindows } from '../external/boot-integration-fixture.js';
import { storageConfig } from '../external/storage/test-fixture.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { createExternalShim } from './external.js';

const incoming = z.union([
  envelope('hello', z.looseObject({ protocol: z.number().int().min(1), manifest: gameManifestSchema })),
  gameToHostSchema,
]);

it('holds startup for a delayed restore and prevents capture until the first checkpoint', async () => {
  const config = { ...storageConfig, indexedDB: undefined, memfs: undefined };
  const seed = createExternalStorage(config);
  seed.localStorage!.setItem('save', 'restored');
  const saved = await seed.capture();
  seed.dispose();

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
      id: 'host-hello',
      t: 'hello',
      payload: { protocol: 1, capabilities: [], mode: 'play', build: 'test', playerIndex: 0, startupHold: true },
    },
  });
  vi.stubGlobal('window', gameWindow);
  vi.stubGlobal('Event', gameWindow.Event);
  vi.stubGlobal('CustomEvent', gameWindow.CustomEvent);
  const order: string[] = [];
  let render = () => {};
  const adapter = createExternalShim({
    actions: [],
    storage: { config },
    waitForCheckpoint: true,
    start(context, shim, checkpoint) {
      order.push(`engine:${context.storage!.localStorage!.getItem('save')}`);
      render = () => {
        order.push('render');
        shim.ready();
        checkpoint();
      };
      return { runtime: { setPaused() {}, dispose() {} } };
    },
  });
  const runtime = await bootExternalGame({
    manifest: { ...createCounterGame().module.manifest, inputs: { actions: {} }, saves: true },
    build: 'test',
    hostOrigin: 'https://app.test',
    adapter,
  });
  try {
    await host.ready;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(order).toEqual([]);
    expect(messages.some(({ t }) => t === 'load.frame')).toBe(false);
    const restored = await host.request({ v: 1, id: 'restore', t: 'save.restore', payload: saved });
    expect(restored.t).toBe('save.restored');
    expect(order).toEqual([]);
    host.send({ v: 1, id: 'resume', t: 'lifecycle.resume', payload: {} });
    await vi.waitFor(() => expect(order).toEqual(['engine:restored']));
    expect(runtime.instance.canSaveNow?.()).toBe(false);
    render();
    await vi.waitFor(() => expect(messages.filter(({ t }) => t === 'load.frame')).toHaveLength(1));
    await vi.waitFor(() => expect(runtime.instance.canSaveNow?.()).toBe(true));
    expect(order).toEqual(['engine:restored', 'render']);
  } finally {
    runtime.dispose();
    host.close();
    hostWindow.close();
    gameWindow.close();
    vi.unstubAllGlobals();
  }
});
