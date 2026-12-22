import { createGameFrame, type GameFrame } from '../../../../../packages/host/src/frame.js';
import { SaveClient } from '../../../../../packages/sdk/src/saves/client.js';
import { Outbox } from '../../../../../packages/sdk/src/saves/outbox.js';

export interface TestFrameOptions {
  gamesOrigin: string;
  gameId: string;
  buildId: string;
  branchId: string;
  userId: string;
  channel: 'draft' | 'preview' | 'live' | 'published';
  draftGrant: string;
  preview: string;
  live: string;
  liveVersion: string;
  seed?: string;
  symlink?: boolean;
}

async function launch(options: TestFrameOptions) {
  const client = new SaveClient<Uint8Array>({
    baseUrl: '/api/v1',
    userId: options.userId,
    gameId: options.gameId,
    buildId: options.buildId,
    branchId: options.branchId,
    deviceId: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    tabId: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    outbox: await Outbox.open('external-storage-fixture'),
    fetch(path, init) {
      const headers = new Headers(init?.headers);
      headers.set('x-test-user', options.userId);
      return fetch(path, { ...init, headers });
    },
  });
  const { channel } = options;
  let frame: GameFrame;
  let restored = false;
  try {
    await new Promise<void>((resolve, reject) => {
      frame = createGameFrame({
        container: document.querySelector('main')!,
        gamesOrigin: options.gamesOrigin,
        gameId: options.gameId,
        buildId: channel === 'preview' ? options.preview : channel === 'live' ? options.live : options.buildId,
        ...(channel === 'draft' ? { draftGrant: options.draftGrant } : {}),
        ...(channel === 'preview' ? { preview: true } : {}),
        ...(channel === 'live' ? { live: true, liveVersion: options.liveVersion } : {}),
        build: channel === 'published' ? 'published' : 'test',
        mode: 'play',
        startupHold: true,
        playerIndex: 0,
        capabilities: [],
        role: () => 'player',
        params: {
          appOrigin: location.origin,
          ...(options.seed ? { seed: options.seed } : {}),
          ...(options.symlink ? { symlink: '1' } : {}),
        },
        onReady(_manifest, _marks, held) {
          void (async () => {
            if (!held || !frame.restoreSave) throw new Error('Fixture requires the existing held save bridge');
            const saved = await client.load('auto', { schema: 1 });
            if (saved.status === 'ok') {
              await frame.restoreSave(saved.save);
              client.adoptRevision('auto', saved.revision);
              restored = true;
            } else if (saved.status !== 'empty') throw new Error(`Unexpected fixture save status ${saved.status}`);
            frame.send('lifecycle.resume', {});
          })().catch(reject);
        },
        onLoad(event) {
          if (event.t === 'load.frame') resolve();
        },
        onError(failure) {
          reject(new Error(failure.message));
        },
      });
    });
  } catch (error) {
    client.dispose();
    throw error;
  }
  return {
    restored,
    async save() {
      const snapshot = await frame.captureSave();
      if (
        !ArrayBuffer.isView(snapshot.data) ||
        Object.prototype.toString.call(snapshot.data) !== '[object Uint8Array]'
      ) {
        throw new Error('Expected captured native save bytes');
      }
      await client.lease();
      return client.put('auto', { ...snapshot, data: snapshot.data as Uint8Array, reason: 'checkpoint' });
    },
    async current() {
      const response = await client.load('auto', { schema: 1 });
      return response.status === 'ok'
        ? { revision: response.revision, status: response.status }
        : { status: response.status };
    },
    close() {
      frame.dispose();
      client.dispose();
    },
  };
}

declare global {
  interface Window {
    storageFixture: {
      launch(options: TestFrameOptions): Promise<boolean>;
      save(): ReturnType<Awaited<ReturnType<typeof launch>>['save']>;
      current(): ReturnType<Awaited<ReturnType<typeof launch>>['current']>;
    };
  }
}
let running: Awaited<ReturnType<typeof launch>> | undefined;
window.storageFixture = {
  async launch(options) {
    running?.close();
    running = await launch(options);
    return running.restored;
  },
  save: () => running!.save(),
  current: () => running!.current(),
};
