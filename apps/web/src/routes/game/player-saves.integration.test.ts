import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { Outbox } from '@gm/sdk/saves';
import { PlayerSaves } from './player-saves';

it('persists the real player outbox offline and uploads it after a reopen', async () => {
  const requireFromSdk = createRequire(resolve(process.cwd(), '../../packages/sdk/package.json'));
  const fakeIndexedDb = requireFromSdk('fake-indexeddb') as Record<string, unknown>;
  for (const [name, value] of Object.entries(fakeIndexedDb)) {
    if (name === 'indexedDB' || name.startsWith('IDB')) vi.stubGlobal(name, value);
  }
  let online = false;
  const requests: Array<{ path: string; headers: Headers }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (!online) throw new TypeError('offline');
      const headers = new Headers(init?.headers);
      requests.push({ path, headers });
      if (path.endsWith('/lease')) return Response.json({ expiresAt: 'later' });
      if (init?.method === 'PUT') return Response.json({ revision: 1 });
      return Response.json({ slots: [] });
    }),
  );
  const scope = { userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' };
  const first = new PlayerSaves(scope);
  await first.write('game_one', 'auto', { saveSchemaVersion: 1, data: { level: 7 } }, 0, {
    branch: 'main',
    buildId: 'build_one',
  });
  first.dispose();
  const second = new PlayerSaves(scope);
  expect((await second.local('auto'))?.save.data).toEqual({ level: 7 });
  await second.confirmRead('auto');
  online = true;
  await second.start();
  expect(requests.map(({ path }) => path)).toEqual(
    expect.arrayContaining(['/api/v1/games/game_one/saves/lease', '/api/v1/games/game_one/saves/auto']),
  );
  expect(requests.every(({ headers }) => headers.get('x-save-user') === 'user_one')).toBe(true);
  expect((await second.local('auto'))?.state).toBe('cached');
  second.dispose();
  await Outbox.deleteDatabase('ogm-saves-v2');
  vi.unstubAllGlobals();
});
