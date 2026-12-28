import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { packImportedSave } from '@ogm/contracts/browser';
import { Outbox } from '@gm/sdk/saves';

import { UnreadableSave } from '../../features/editor/save-api';
import { PlayerSaves } from './player-saves';

/* Start over in an imported game (#4310): the first new save names the revision it replaces. */

const scope = { userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' };
const context = { branch: 'main', buildId: 'build_one' };
const requireFromSdk = createRequire(resolve(process.cwd(), '../../packages/sdk/package.json'));
const fakeIndexedDb = requireFromSdk('fake-indexeddb') as Record<string, unknown> & {
  IDBFactory: new () => IDBFactory;
};
const slot = { userId: 'user_one', gameId: 'game_one', slotId: 'auto', kind: 'auto', headRevision: 3, status: 'ok' };

const current = {
  upstream: 'u1',
  engine: 'e1',
  game: 'g1',
  mods: [],
  shim: 's1',
  format: 'f2',
  namespace: 'main',
};
const older = { ...current, format: 'f1' };
const bundle = (compatibility = current) =>
  packImportedSave({ saveSchemaVersion: 1, compatibility, files: [{ path: 'world', bytes: new Uint8Array([7]) }] });

let body: Uint8Array;
let puts: Headers[];
let saves: PlayerSaves;

beforeEach(() => {
  for (const [name, value] of Object.entries(fakeIndexedDb)) if (name.startsWith('IDB')) vi.stubGlobal(name, value);
  vi.stubGlobal('indexedDB', new fakeIndexedDb.IDBFactory());
  body = new TextEncoder().encode('not a save bundle');
  puts = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'https://ogm.test');
      if (pathname.endsWith('/lease')) return Response.json({ expiresAt: 'later' });
      if (pathname.endsWith('/keep')) return Response.json({ kept: true });
      if (init?.method === 'PUT') {
        puts.push(new Headers(init.headers));
        return Response.json({ revision: 3 + puts.length });
      }
      if (pathname.endsWith('/saves/auto'))
        return new Response(new Uint8Array(body), {
          headers: { 'x-save-revision': '3', 'x-save-schema': '1', 'x-save-format': 'ogm-imported-v1' },
        });
      return Response.json({ slots: [slot] });
    }),
  );
  saves = new PlayerSaves(scope).forManifest({
    saveSchema: 1,
    migratesFrom: 1,
    importedSave: current,
    importedSaveMigratesFrom: [older],
  });
});

afterEach(async () => {
  const closed = vi.spyOn(Outbox.prototype, 'close');
  saves.dispose();
  await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  closed.mockRestore();
  vi.unstubAllGlobals();
});

async function writes(...heads: number[]) {
  for (const [index, head] of (heads.length ? heads : [3, 4]).entries()) {
    const data = await bundle();
    await saves.write('game_one', 'auto', { saveSchemaVersion: 1, data }, head, context);
    await vi.waitFor(() => expect(puts).toHaveLength(index + 1));
  }
  return puts.map((headers) => [
    headers.get('if-match'),
    headers.get('x-save-migrated-from'),
    headers.get('x-save-reason'),
  ]);
}

it('names a bundle that does not unpack on the first new save', async () => {
  await saves.start();
  await saves.cloudList({ schema: 1 });
  await expect(saves.read('game_one', 'auto')).rejects.toBeInstanceOf(UnreadableSave);
  await saves.keepUnreadable(3);
  expect(await writes()).toEqual([
    ['3', '3', 'checkpoint'],
    ['4', null, 'checkpoint'],
  ]);
});

it('replaces an older format the game refused as a migration, once', async () => {
  body = await bundle(older);
  await saves.start();
  await saves.cloudList({ schema: 1 });
  await saves.read('game_one', 'auto');
  // The game threw restoring it, so no revision comes with the error.
  await saves.keepUnreadable();
  /* The SDK's own keep tracking names it once more on the next ordinary save, and then no longer. */
  expect(await writes(3, 4, 5)).toEqual([
    ['3', '3', 'migration'],
    ['4', '3', 'checkpoint'],
    ['5', null, 'checkpoint'],
  ]);
});

it('keeps a current-format save the game refused out of the migration path', async () => {
  body = await bundle();
  await saves.start();
  await saves.cloudList({ schema: 1 });
  await saves.read('game_one', 'auto');
  await saves.keepUnreadable();
  expect((await writes())[0]).toEqual(['3', '3', 'checkpoint']);
});
