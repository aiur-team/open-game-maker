import {
  SDK_PROTOCOL,
  gameHelloSchema,
  gameToHostSchema,
  type GameToHost,
  type HostToGame,
} from '@ogm/contracts/bridge';
import type { SaveData } from '@ogm/contracts/game';
import { openHostBridge } from '@ogm/iframe-bridge';

import { boot } from '../../core/boot.js';
import { createCounterGame } from '../../test/fixtures/counter-game.js';
import { IndexedDbSaveStore, SaveClient, type PutResult } from '../index.js';

const inbound = gameHelloSchema.or(gameToHostSchema);

async function startHost() {
  const client = new SaveClient({
    mode: 'local',
    store: await IndexedDbSaveStore.open('offline-save-fixture'),
    gameId: 'counter',
    releaseId: 'release-1',
    buildId: 'build-1',
    deviceId: 'browser-1',
    profileId: 'player-1',
    profile: 'web',
  });
  await client.start();

  const frame = document.createElement('iframe');
  document.body.append(frame);
  let ready!: () => void;
  const gameReady = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let writing: Promise<PutResult> | undefined;
  const bridge = openHostBridge(frame, {
    gameOrigin: location.origin,
    validate(raw) {
      const result = inbound.safeParse(raw);
      return result.success ? result.data : null;
    },
    onMessage(message) {
      if (message.t === 'ready') ready();
      if (message.t === 'save.write') {
        const save = message.payload as SaveData<unknown>;
        writing = client.put('auto', { ...save, reason: 'hidden' });
      }
    },
    hello: {
      v: 1,
      id: 'fixture-hello',
      t: 'hello',
      payload: {
        protocol: SDK_PROTOCOL,
        capabilities: [],
        mode: 'play',
        build: 'test',
        playerIndex: 0,
        startupHold: true,
      },
    },
  });
  frame.src = './game';

  let sequence = 0;
  const request = (t: HostToGame['t'], payload: unknown) =>
    bridge.request<GameToHost>({ v: 1, id: `fixture-${++sequence}`, t, payload });
  await gameReady;
  const stored = await client.load('auto', { schema: 1 });
  if (stored.status === 'ok') {
    const restored = await request('save.restore', stored.save);
    if (restored.t !== 'save.restored') throw new Error('Fixture game did not restore');
  } else if (stored.status !== 'empty') {
    throw new Error(`Unexpected fixture save status ${stored.status}`);
  }
  bridge.send({ v: 1, id: 'fixture-resume', t: 'lifecycle.resume', payload: {} });

  return {
    async snapshot() {
      const captured = await request('save.capture', {});
      if (captured.t !== 'save.captured') throw new Error('Fixture game did not send its current save');
      return captured.payload.save;
    },
    async incrementAndSuspend() {
      await request('test.inject', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go: true } });
      await request('test.advanceTime', { ms: 17 });
      const ack = await request('lifecycle.suspend', {});
      if (ack.t !== 'lifecycle.suspend.ack' || !writing) throw new Error('Suspend did not send a save before ack');
      return writing;
    },
  };
}

declare global {
  interface Window {
    offlineSaveFixture: ReturnType<typeof startHost>;
  }
}

if (window.top === window) {
  window.offlineSaveFixture = startHost();
} else {
  void boot(createCounterGame({ migrate: false }).module, {
    hostOrigin: location.origin,
    build: 'test',
    headless: true,
  });
}
