import { envelope, gameManifestSchema, gameToHostSchema, type Envelope } from '@ogm/contracts';
import { openHostBridge } from '@ogm/iframe-bridge';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bootExternalGame } from './index.js';
import { bridgeWindows } from './boot-integration-fixture.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const gameHello = envelope('hello', z.looseObject({ protocol: z.number().int().min(1), manifest: gameManifestSchema }));
const incoming = z.union([gameHello, gameToHostSchema]);

afterEach(() => vi.unstubAllGlobals());

it('connects a synthetic external game to a real host bridge and pauses its simulation', async () => {
  const { hostDom, gameDom, hostWindow, gameWindow } = bridgeWindows();

  const messages: Envelope<string, unknown>[] = [];
  vi.stubGlobal('window', hostWindow);
  const host = openHostBridge({ contentWindow: gameWindow } as unknown as HTMLIFrameElement, {
    gameOrigin: 'https://games.test',
    validate: (raw) => {
      const parsed = incoming.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    onMessage: (value) => messages.push(value),
    hello: {
      v: 1,
      id: 'host-hello',
      t: 'hello',
      payload: {
        protocol: 1,
        capabilities: ['host.pause', 'host.menuResume'],
        mode: 'edit',
        build: 'test',
        playerIndex: 0,
      },
    },
  });
  vi.stubGlobal('window', gameWindow);
  vi.stubGlobal('Event', gameWindow.Event);
  vi.stubGlobal('CustomEvent', gameWindow.CustomEvent);
  let simulating = true;
  let position = 0;
  let frameReady = () => {};
  const go = vi.fn();
  const start = vi.fn();
  const manifest = {
    ...createCounterGame().module.manifest,
    inputs: { actions: { go: 'button' as const, start: 'button' as const } },
    saves: false,
  };
  const runtime = await bootExternalGame({
    manifest,
    build: 'test',
    hostOrigin: 'https://app.test',
    adapter: {
      start(context) {
        frameReady = context.firstFrame;
      },
      pause() {
        simulating = false;
      },
      resume() {
        simulating = true;
      },
      dispose() {},
      input: { bindings: { go, start }, pauseAction: 'start', disableNativeReaders: () => () => {}, release() {} },
    },
  });
  await host.ready;
  await vi.waitFor(() => expect(messages.some((item) => item.t === 'ready')).toBe(true));
  expect(runtime.hooks.renderGameToText()).toMatchObject({ state: null, stateUnavailable: true });
  expect(messages.some((item) => item.t === 'load.frame')).toBe(false);
  gameWindow.dispatchEvent(new gameWindow.KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
  await vi.waitFor(() => expect(messages.some((item) => item.t === 'host.pause')).toBe(true));
  frameReady();
  await vi.waitFor(() => expect(messages.some((item) => item.t === 'load.frame')).toBe(true));
  host.send({
    v: 1,
    id: 'input',
    t: 'input.frame',
    payload: {
      playerIndex: 0,
      tick: 0,
      source: 'gamepad',
      actions: { go: true },
    },
  });
  await host.request({ v: 1, id: 'step', t: 'test.advanceTime', payload: { ms: 20 } });
  expect(go).toHaveBeenCalledExactlyOnceWith(true, 0);
  host.send({ v: 1, id: 'pause', t: 'lifecycle.pause', payload: {} });
  await host.request({ v: 1, id: 'paused-step', t: 'test.advanceTime', payload: { ms: 20 } });
  if (simulating) position += 1;
  expect(position).toBe(0);
  host.send({ v: 1, id: 'resume', t: 'lifecycle.resume', payload: {} });
  await host.request({ v: 1, id: 'resumed-step', t: 'test.advanceTime', payload: { ms: 20 } });
  if (simulating) position += 1;
  expect(position).toBe(1);
  host.send({ v: 1, id: 'menu-resume', t: 'navigation.menuResume', payload: {} });
  await host.request({ v: 1, id: 'menu-step', t: 'test.advanceTime', payload: { ms: 20 } });
  expect(start).toHaveBeenCalledWith(true, 0);
  await host.request({ v: 1, id: 'menu-release', t: 'test.advanceTime', payload: { ms: 150 } });
  expect(start).toHaveBeenLastCalledWith(false, 0);
  runtime.dispose();
  host.close();
  hostDom.window.close();
  gameDom.window.close();
});
