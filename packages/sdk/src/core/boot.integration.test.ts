import 'fake-indexeddb/auto';
import { JSDOM } from 'jsdom';
import {
  BRIDGE_MAX_BYTES,
  envelope,
  gameManifestSchema,
  gameToHostSchema,
  type Envelope,
  type SceneHead,
} from '@ogm/contracts';
import { openHostBridge } from '@ogm/iframe-bridge';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { boot } from './boot.js';
import { IndexedDbSaveStore, SaveClient, type SaveInput } from '../saves/index.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const gameHelloSchema = envelope(
  'hello',
  z.looseObject({ protocol: z.number().int().min(1), manifest: gameManifestSchema }),
);
const gameBridgeInboundSchema = z.union([gameHelloSchema, gameToHostSchema]);

function connectWindows(mode: 'test' | 'edit', onMessage = vi.fn()) {
  const hostDom = new JSDOM('', { url: 'https://app.test' });
  const gameDom = new JSDOM('', { url: 'https://games.test' });
  const hostWindow = hostDom.window;
  const gameWindow = gameDom.window;
  Object.defineProperty(gameWindow, 'parent', { value: hostWindow });
  hostWindow.postMessage = ((data: unknown) => {
    hostWindow.dispatchEvent(
      new hostWindow.MessageEvent('message', {
        data,
        origin: 'https://games.test',
        source: gameWindow as unknown as Window,
      }),
    );
  }) as typeof hostWindow.postMessage;
  gameWindow.postMessage = ((data: unknown, _origin: string, transfer?: Transferable[]) => {
    gameWindow.dispatchEvent(
      new gameWindow.MessageEvent('message', {
        data,
        origin: 'https://app.test',
        source: hostWindow as unknown as Window,
        ports: transfer as MessagePort[],
      }),
    );
  }) as typeof gameWindow.postMessage;

  vi.stubGlobal('window', hostWindow);
  const host = openHostBridge({ contentWindow: gameWindow } as unknown as HTMLIFrameElement, {
    gameOrigin: 'https://games.test',
    validate: (raw) => {
      const parsed = gameBridgeInboundSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    onMessage,
    hello: {
      v: 1,
      id: 'host-hello',
      t: 'hello',
      payload: { protocol: 1, capabilities: [], mode, build: 'test', playerIndex: 0 },
    },
  });

  vi.stubGlobal('window', gameWindow);
  return { host, hostDom, gameDom };
}

describe('boot bridge integration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('boots across host and game windows, serves test requests and flushes on suspend', async () => {
    const hostDom = new JSDOM('', { url: 'https://app.test' });
    const gameDom = new JSDOM('', { url: 'https://games.test' });
    const hostWindow = hostDom.window;
    const gameWindow = gameDom.window;
    Object.defineProperty(gameWindow, 'parent', { value: hostWindow });
    hostWindow.postMessage = ((data: unknown) => {
      hostWindow.dispatchEvent(
        new hostWindow.MessageEvent('message', {
          data,
          origin: 'https://games.test',
          source: gameWindow as unknown as Window,
        }),
      );
    }) as typeof hostWindow.postMessage;
    gameWindow.postMessage = ((data: unknown, _origin: string, transfer?: Transferable[]) => {
      gameWindow.dispatchEvent(
        new gameWindow.MessageEvent('message', {
          data,
          origin: 'https://app.test',
          source: hostWindow as unknown as Window,
          ports: transfer as MessagePort[],
        }),
      );
    }) as typeof gameWindow.postMessage;

    vi.stubGlobal('window', hostWindow);
    const databaseName = `boot-suspend-${crypto.randomUUID()}`;
    const client = new SaveClient({
      mode: 'local',
      store: await IndexedDbSaveStore.open(databaseName),
      gameId: 'counter',
      buildId: 'test',
      releaseId: 'test',
      deviceId: 'browser',
      profileId: 'player',
    });
    let writing: ReturnType<typeof client.put> | undefined;
    const host = openHostBridge({ contentWindow: gameWindow } as unknown as HTMLIFrameElement, {
      gameOrigin: 'https://games.test',
      validate: (raw) => {
        const parsed = gameBridgeInboundSchema.safeParse(raw);
        return parsed.success ? parsed.data : null;
      },
      onMessage(message) {
        if (message.t === 'scenes.request') {
          const { requestId } = message.payload as { requestId: string };
          host.send({
            v: 1,
            id: 'scene-answer',
            t: 'scenes.result',
            payload: { requestId, ok: true, kind: 'list', scenes: [{ scene: 'room', rev: 1, hash: 'a'.repeat(64) }] },
          });
        }
        if (message.t === 'save.write') writing = client.put('auto', message.payload as SaveInput<unknown>);
      },
      hello: {
        v: 1,
        id: 'host-hello',
        t: 'hello',
        payload: { protocol: 1, capabilities: ['scenes'], mode: 'test', build: 'test', playerIndex: 0 },
      },
    });

    vi.stubGlobal('window', gameWindow);
    const { module } = createCounterGame();
    const mount = module.mount;
    module.mount = async (hostApi, design, save) => {
      expect(await hostApi.scenes!.list()).toEqual([{ scene: 'room', rev: 1, hash: 'a'.repeat(64) }]);
      return mount(hostApi, design, save);
    };
    const runtime = await boot(module, { hostOrigin: 'https://app.test', build: 'test', headless: true });
    await host.ready;
    const response = await host.request<Envelope<'test.result', { ok: boolean }>>({
      v: 1,
      id: 'advance-1',
      t: 'test.advanceTime',
      payload: { ms: 1000 },
    });

    expect(response.payload.ok).toBe(true);
    expect(response.replyTo).toBe('advance-1');
    expect(runtime.clock.tick).toBe(60);
    runtime.instance.screenToWorld = (x, y) => [x * 10, 0, y * 10];
    const projected = await host.request<Envelope<'editor.projected', { position: [number, number, number] | null }>>({
      v: 1,
      id: 'project-1',
      t: 'editor.project',
      payload: { x: 0.25, y: 0.75 },
    });
    expect(projected.replyTo).toBe('project-1');
    expect(projected.payload.position).toEqual([2.5, 0, 7.5]);
    delete runtime.instance.screenToWorld;
    const missed = await host.request<Envelope<'editor.projected', { position: null }>>({
      v: 1,
      id: 'project-2',
      t: 'editor.project',
      payload: { x: 0.5, y: 0.5 },
    });
    expect(missed.payload.position).toBeNull();
    const started = performance.now();
    const suspend = await host.request<Envelope<'lifecycle.suspend.ack', object>>(
      { v: 1, id: 'suspend-1', t: 'lifecycle.suspend', payload: {} },
      250,
    );
    expect(suspend).toMatchObject({ t: 'lifecycle.suspend.ack', replyTo: 'suspend-1' });
    expect(await writing).toEqual({ state: 'saved_local', revision: 0 });
    expect(performance.now() - started).toBeLessThan(250);
    expect(await client.load('auto', { schema: 1 })).toMatchObject({
      status: 'ok',
      save: runtime.instance.serialize(),
    });
    client.dispose();
    indexedDB.deleteDatabase(databaseName);
    runtime.dispose();
    host.close();
    hostDom.window.close();
    gameDom.window.close();
  });

  it('loads the selected revision into the running game only in edit mode', async () => {
    const onMessage = vi.fn();
    const { host, hostDom, gameDom } = connectWindows('edit', onMessage);
    const { module } = createCounterGame();
    const loaded = vi.fn();
    const mount = module.mount;
    module.mount = async (...args) => {
      const instance = await mount(...args);
      instance.loadScene = ({ rev, doc }) => {
        if (doc.packAdapter !== 'counter') throw new Error('Unsupported scene adapter');
        loaded(doc);
        instance.restore({ saveSchemaVersion: 1, data: { counter: rev, entities: {}, players: [] } });
      };
      return instance;
    };
    const runtime = await boot(module, { hostOrigin: 'https://app.test', build: 'test', headless: true });
    const head: SceneHead = {
      rev: 4,
      doc: {
        schemaVersion: 1,
        game: 'counter',
        scene: 'room',
        packAdapter: 'counter',
        layers: {
          floor: {
            kind: 'tiles',
            order: 0,
            tiles: { '0,0': { asset: 'stone', props: { data: 'x'.repeat(BRIDGE_MAX_BYTES) } } },
          },
        },
        objects: {},
        hd2d: {},
      },
    };
    const open = (id: string, payload: SceneHead) => host.request({ v: 1, id, t: 'editor.scene.load', payload }, 1_000);
    try {
      await vi.waitFor(() =>
        expect(onMessage).toHaveBeenCalledWith(
          expect.objectContaining({ t: 'ready', payload: expect.objectContaining({ sceneLoading: true }) }),
        ),
      );
      await expect(open('open-room', head)).resolves.toMatchObject({
        t: 'editor.scene.loaded',
        replyTo: 'open-room',
        payload: { ok: true },
      });
      expect(runtime.instance.serialize().data.counter).toBe(4);
      expect(loaded).toHaveBeenCalledExactlyOnceWith(head.doc);
      await expect(
        open('invalid-adapter', { rev: 5, doc: { ...head.doc, packAdapter: 'other' } }),
      ).resolves.toMatchObject({
        t: 'editor.scene.loaded',
        replyTo: 'invalid-adapter',
        payload: { ok: false },
      });

      host.send({ v: 1, id: 'play', t: 'mode.set', payload: { mode: 'play' } });
      await expect(open('open-in-play', { ...head, rev: 6 })).resolves.toMatchObject({
        t: 'editor.scene.loaded',
        replyTo: 'open-in-play',
        payload: { ok: false },
      });
      expect(runtime.instance.serialize().data.counter).toBe(4);
    } finally {
      runtime.dispose();
      host.close();
      hostDom.window.close();
      gameDom.window.close();
    }
  });
});
