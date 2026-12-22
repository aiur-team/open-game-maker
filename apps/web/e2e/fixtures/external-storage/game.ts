import { bootExternalGame } from '../../../../../packages/sdk/src/external/index.js';
import { makeMemfs, storageConfig } from '../../../../../packages/sdk/src/external/storage/test-fixture.js';
import { createCounterGame } from '../../../../../packages/sdk/src/test/fixtures/counter-game.js';

function request<T>(operation: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    operation.addEventListener('success', () => resolve(operation.result), { once: true });
    operation.addEventListener('error', () => reject(operation.error), { once: true });
  });
}

const params = new URLSearchParams(location.search);
const opaque = window.origin === 'null';
const native = opaque ? undefined : window.localStorage;
if (native) native.setItem('save', 'native-sentinel');
const data = document.querySelector('output')!;
const hostOrigin = params.get('appOrigin');
if (!hostOrigin) throw new Error('Fixture host origin is required');

void bootExternalGame({
  build: 'test',
  hostOrigin,
  manifest: { ...createCounterGame().module.manifest, inputs: { actions: {} }, saves: true },
  adapter: {
    storage: { config: storageConfig },
    async start(context) {
      const fs = makeMemfs();
      context.storage!.attachMemfs(fs);
      const { localStorage, indexedDB } = context.storage!;
      const db = await request(indexedDB!.open('progress', 2));
      const hero = await request(db.transaction('players').objectStore('players').get('hero'));
      const save = localStorage!.getItem('save');
      const files = save === null ? null : [...fs.readFile('/home/player/profile.dat')];
      const firstTick = {
        save,
        hero: hero ?? null,
        files,
        opaque,
        ready: true,
        scratch: localStorage!.getItem('scratch'),
      };
      const seed = params.get('seed');
      if (seed) {
        localStorage!.setItem('save', seed);
        localStorage!.setItem('scratch', 'volatile');
        fs.writeFile('/home/player/profile.dat', Uint8Array.of(1, 2, 3));
        await request(db.transaction('players', 'readwrite').objectStore('players').put(7, 'hero'));
      }
      if (params.has('symlink')) fs.symlink('/home/player/profile.dat');
      data.textContent = JSON.stringify({ ...firstTick, native: native?.getItem('save') ?? null });
      context.firstFrame();
    },
    pause() {},
    resume() {},
    dispose() {},
    input: { bindings: {}, disableNativeReaders: () => () => {}, release() {} },
  },
}).catch((error: unknown) => {
  data.textContent = `Fixture failed: ${String(error)}`;
});
