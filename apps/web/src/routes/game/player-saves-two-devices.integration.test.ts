import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Outbox } from '@gm/sdk/saves';

/*
 * One account plays one game on two devices (Kevin 12-23, iPhone Safari): a desktop tab left open held the save lease,
 * so every save on the phone he was playing on was refused and showed "Save failed", three times over.
 * The device the player opens takes the lease over; the device left behind keeps its saves locally and says so once.
 */

const device = vi.hoisted(() => ({ id: 'device_desktop', tab: 'tab_desktop' }));
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../../lib/notify/slice', () => ({ pushToast }));
vi.mock('../../features/editor/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../features/editor/api')>();
  return {
    ...actual,
    saveDeviceId: () => device.id,
    get tabId() {
      return device.tab;
    },
  };
});

import { PlayerSaves } from './player-saves';
import { SAVE_ELSEWHERE } from './save-lease';

const scope = { userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' };
const context = { branch: 'main', buildId: 'build_one' };
const requireFromSdk = createRequire(resolve(process.cwd(), '../../packages/sdk/package.json'));
const fakeIndexedDb = requireFromSdk('fake-indexeddb') as Record<string, unknown> & {
  IDBFactory: new () => IDBFactory;
};

/** The save server's lease rules (services/api/src/saves/lease.ts): one device per account and game. */
let holder: string | undefined;
let cloud: number[];
const devices: PlayerSaves[] = [];

/** Each device has its own browser storage. */
async function openDevice(id: string): Promise<PlayerSaves> {
  device.id = id;
  device.tab = `tab_${id}`;
  vi.stubGlobal('indexedDB', new fakeIndexedDb.IDBFactory());
  const saves = new PlayerSaves(scope);
  devices.push(saves);
  await saves.start();
  return saves;
}

const save = (saves: PlayerSaves, level: number) =>
  saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: { level } }, cloud.length, context);

beforeEach(() => {
  for (const [name, value] of Object.entries(fakeIndexedDb)) if (name.startsWith('IDB')) vi.stubGlobal(name, value);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  holder = undefined;
  cloud = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'https://ogm.test');
      if (pathname.endsWith('/lease') || pathname.endsWith('/lease/heartbeat')) {
        const body = JSON.parse(String(init?.body)) as { deviceId: string; takeover?: boolean };
        if (pathname.endsWith('/heartbeat'))
          return holder === body.deviceId
            ? Response.json({ expiresAt: 'later' })
            : Response.json({ heldBy: holder ?? null }, { status: 423 });
        if (holder !== undefined && holder !== body.deviceId && body.takeover !== true)
          return Response.json({ heldBy: holder }, { status: 409 });
        holder = body.deviceId;
        return Response.json({ expiresAt: 'later' });
      }
      if (init?.method === 'PUT') {
        const headers = new Headers(init.headers);
        const key = headers.get('idempotency-key') ?? '';
        if (key.slice(0, key.lastIndexOf(':')) !== holder) return Response.json({ heldBy: holder }, { status: 423 });
        if (Number(headers.get('if-match')) !== cloud.length)
          return Response.json({ headRevision: cloud.length }, { status: 409 });
        cloud.push(cloud.length + 1);
        return Response.json({ revision: cloud.length });
      }
      return Response.json({ slots: [] });
    }),
  );
});

afterEach(async () => {
  const closed = vi.spyOn(Outbox.prototype, 'close');
  const open = devices.splice(0);
  for (const saves of open) saves.dispose();
  // Each device's storage closes after its last write settles; keep the stubs until then.
  await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(open.length));
  closed.mockRestore();
  vi.unstubAllGlobals();
  pushToast.mockClear();
});

it('lets the phone the player just opened save while a desktop tab is still open', async () => {
  const desktop = await openDevice('device_desktop');
  await save(desktop, 1);
  await vi.waitFor(() => expect(cloud).toHaveLength(1));

  const phone = await openDevice('device_phone');
  await vi.waitFor(() => expect(holder).toBe('device_phone'));
  // A Versus match ends, the player opens the menu, then leaves: three saves, all reach the cloud.
  for (const level of [2, 3, 4]) {
    await save(phone, level);
    await vi.waitFor(() => expect(cloud).toHaveLength(level));
  }
  expect(pushToast).not.toHaveBeenCalled();
});

it('keeps the left-open desktop saving quietly on itself, with one calm notice', async () => {
  const desktop = await openDevice('device_desktop');
  await openDevice('device_phone');
  await vi.waitFor(() => expect(holder).toBe('device_phone'));

  // The idle desktop's game keeps autosaving: nothing goes over the phone's lease, and nothing is called a failure.
  for (const level of [5, 6, 7]) await expect(save(desktop, level)).resolves.toBeDefined();
  await vi.waitFor(() => expect(pushToast).toHaveBeenCalled());
  expect(cloud).toHaveLength(0);
  expect(holder).toBe('device_phone');
  expect(pushToast).toHaveBeenCalledExactlyOnceWith(SAVE_ELSEWHERE);
  expect((await desktop.local('auto'))?.save.data).toEqual({ level: 7 });
});
