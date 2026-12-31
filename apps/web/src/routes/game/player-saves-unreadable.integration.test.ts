import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Outbox } from '@gm/sdk/saves';

import { UnreadableSave } from '../../features/editor/save-api';
import { PlayerSaves } from './player-saves';

/*
 * A save that arrives but cannot be opened is the player's to decide on (core #4302). When they start over, the
 * unreadable revision is kept for good: the first new save names it, and the server never prunes a named revision.
 */

const scope = { userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' };
const context = { branch: 'main', buildId: 'build_one' };
const requireFromSdk = createRequire(resolve(process.cwd(), '../../packages/sdk/package.json'));
const fakeIndexedDb = requireFromSdk('fake-indexeddb') as Record<string, unknown> & {
  IDBFactory: new () => IDBFactory;
};
const slot = { userId: 'user_one', gameId: 'game_one', slotId: 'auto', kind: 'auto', headRevision: 3, status: 'ok' };

let online: boolean;
let body: string;
let puts: Headers[];
/** Each request in order: the keep requests (#4326) and the uploads. */
let sent: string[];
let saves: PlayerSaves;

beforeEach(() => {
  for (const [name, value] of Object.entries(fakeIndexedDb)) if (name.startsWith('IDB')) vi.stubGlobal(name, value);
  vi.stubGlobal('indexedDB', new fakeIndexedDb.IDBFactory());
  online = true;
  body = '\u001f\u008b not a save';
  puts = [];
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (!online) throw new TypeError('offline');
      const { pathname } = new URL(input, 'https://ogm.test');
      if (pathname.endsWith('/lease')) return Response.json({ expiresAt: 'later' });
      if (init?.method === 'POST' && pathname.endsWith('/keep')) {
        sent.push(pathname.split('/saves/')[1]!);
        return Response.json({ kept: true });
      }
      if (init?.method === 'PUT') {
        sent.push('PUT');
        puts.push(new Headers(init.headers));
        return Response.json({ revision: 3 + puts.length });
      }
      if (pathname.endsWith('/saves/auto')) return new Response(body, { headers: { 'x-save-revision': '3' } });
      return Response.json({ slots: [slot] });
    }),
  );
  saves = new PlayerSaves(scope).forManifest({ saveSchema: 1 });
});

afterEach(async () => {
  const closed = vi.spyOn(Outbox.prototype, 'close');
  saves.dispose();
  await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  closed.mockRestore();
  vi.unstubAllGlobals();
});

const write = (level: number) => saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: { level } }, 3, context);

it('tells a save that does not decode from one that did not arrive', async () => {
  await saves.cloudList({ schema: 1 });
  await expect(saves.read('game_one', 'auto')).rejects.toMatchObject({ reason: 'decode-failed', revision: 3 });
  body = 'null';
  await expect(saves.read('game_one', 'auto')).rejects.toMatchObject({ reason: 'decode-failed', revision: 3 });
  online = false;
  await expect(saves.read('game_one', 'auto')).rejects.toMatchObject({
    name: 'SaveNotFetched',
    cause: expect.any(TypeError) as unknown,
  });
});

it('keeps the unreadable cloud revision with the first save after Start over, and only that one', async () => {
  await saves.start();
  await saves.cloudList({ schema: 1 });
  await expect(saves.read('game_one', 'auto')).rejects.toBeInstanceOf(UnreadableSave);
  await saves.keepUnreadable();
  await write(1);
  await vi.waitFor(() => expect(puts).toHaveLength(1));
  await saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: { level: 2 } }, 4, context);
  await vi.waitFor(() => expect(puts).toHaveLength(2));
  expect(puts.map((headers) => [headers.get('if-match'), headers.get('x-save-migrated-from')])).toEqual([
    ['3', '3'],
    ['4', null],
  ]);
  expect(puts[0]!.get('x-save-reason')).not.toBe('migration');
});

it('asks the server to keep the unreadable revision at Start over, before anything is saved (#4326)', async () => {
  await saves.start();
  await saves.cloudList({ schema: 1 });
  await expect(saves.read('game_one', 'auto')).rejects.toBeInstanceOf(UnreadableSave);
  await saves.keepUnreadable();
  expect(sent).toEqual(['auto/revisions/3/keep']);
  await write(1);
  await vi.waitFor(() => expect(sent).toEqual(['auto/revisions/3/keep', 'PUT']));
});

it('asks again once back online, before the first save goes up (#4326)', async () => {
  await saves.start();
  await saves.cloudList({ schema: 1 });
  await expect(saves.read('game_one', 'auto')).rejects.toBeInstanceOf(UnreadableSave);
  online = false;
  await saves.keepUnreadable();
  await write(1);
  expect(sent).toEqual([]);
  online = true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(sent).toEqual(['auto/revisions/3/keep', 'PUT']));
});

it('keeps the cloud revision that would not decode, even with a copy of an earlier save on this device', async () => {
  online = false;
  await write(7);
  await saves.local('auto');
  online = true;
  await saves.cloudList({ schema: 1 });
  // The revision comes with the error: a copy on this device is not what failed.
  await saves.keepUnreadable(5);
  await saves.start();
  await write(8);
  await vi.waitFor(() => expect(puts.some((headers) => headers.get('x-save-migrated-from') === '5')).toBe(true));
});

it('keeps an unsynced save on this device when the game could not restore it, and offers it back', async () => {
  online = false;
  await write(7);
  expect((await saves.local('auto'))?.state).not.toBe('cached');
  expect(saves.recovery).toBeUndefined();
  await saves.keepUnreadable();
  expect(saves.recovery).toBeDefined();
  online = true;
  body = JSON.stringify({ saveSchemaVersion: 1, data: { level: 1 } });
  const { local } = await saves.recovery!.snapshot();
  expect(local).toHaveLength(1);
  await expect(saves.recovery!.read({ kind: 'local', key: local[0]!.key })).resolves.toMatchObject({
    data: { level: 7 },
  });
});
