import { randomBytes } from 'node:crypto';
import { packImportedSave } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { getSave, putSave } from '../../../apps/web/src/features/editor/api.js';
import { browserFetch, ids, setup } from './saves-web-client.fixture.js';

afterEach(() => vi.unstubAllGlobals());

it('round trips an imported binary save through the player and authenticated API', async () => {
  const { app } = await setup();
  vi.stubGlobal('fetch', browserFetch(app));
  const data = await packImportedSave({
    saveSchemaVersion: 1,
    compatibility: {
      upstream: 'u1',
      engine: 'e1',
      game: 'g1',
      mods: [],
      shim: 's1',
      format: 'f1',
      namespace: 'main',
    },
    files: [{ path: 'world.bin', bytes: new Uint8Array(randomBytes(600 * 1024)) }],
  });
  await putSave(ids.game, 'auto', { saveSchemaVersion: 1, data }, undefined, { branch: 'main', buildId: ids.build });
  const restored = await getSave(ids.game, 'auto');
  expect(restored.saveSchemaVersion).toBe(1);
  expect(Buffer.compare(Buffer.from(restored.data as Uint8Array), Buffer.from(data))).toBe(0);
});
