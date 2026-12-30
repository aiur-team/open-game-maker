import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { Outbox } from '@gm/sdk/saves';
import { notifyState } from '../../lib/notify/slice';
import { PlayerSaves } from './player-saves';

it('keeps saves on the device without calling them failed, and sends them after a new sign-in', async () => {
  const requireFromSdk = createRequire(resolve(process.cwd(), '../../packages/sdk/package.json'));
  const fakeIndexedDb = requireFromSdk('fake-indexeddb') as Record<string, unknown>;
  for (const [name, value] of Object.entries(fakeIndexedDb)) {
    if (name === 'indexedDB' || name.startsWith('IDB')) vi.stubGlobal(name, value);
  }
  let signedIn = false;
  let revision = 0;
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (!signedIn) return Response.json({ error: 'unauthenticated' }, { status: 401 });
    if (path.endsWith('/lease')) return Response.json({ expiresAt: 'later' });
    if (init?.method === 'PUT') return Response.json({ revision: ++revision });
    return Response.json({ slots: [] });
  });
  vi.stubGlobal('fetch', fetch);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  saves.onSignedOut = vi.fn();
  const context = { branch: 'main', buildId: 'build_one' };
  await saves.start();
  await vi.waitFor(() => expect(saves.onSignedOut).toHaveBeenCalledOnce());

  fetch.mockClear();
  await saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: { level: 7 } }, 0, context);
  // An automatic save reads the list afterwards. A refusal there used to say "Save failed".
  const list = await saves.list('game_one', { schema: 1 });
  expect(list).toMatchObject({ value: { slots: [{ slotId: 'auto', status: 'ok' }] } });
  expect(fetch).not.toHaveBeenCalled();
  expect(notifyState().toasts).toEqual([]);

  signedIn = true;
  saves.takeOver();
  await vi.waitFor(async () => expect((await saves.local('auto'))?.state).toBe('cached'));
  expect(revision).toBe(1);
  saves.dispose();
  await Outbox.deleteDatabase('ogm-saves-v2');
  vi.unstubAllGlobals();
});
