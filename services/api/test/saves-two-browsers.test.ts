import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const browser = vi.hoisted(() => ({ id: '' }));
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../../../apps/web/src/lib/notify/slice.js', () => ({ pushToast }));
vi.mock('../../../apps/web/src/features/editor/api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../apps/web/src/features/editor/api.js')>()),
  saveDeviceId: () => browser.id,
}));

import { PlayerSaves, SAVE_CONFLICT } from '../../../apps/web/src/routes/game/player-saves.js';
import { SAVE_ELSEWHERE } from '../../../apps/web/src/routes/game/save-lease.js';
import { saveOptions } from '../../../apps/web/src/routes/game/startup-save.js';
import { browserFetch, ids, setup } from './saves-web-client.fixture.js';

// The web player's save code against this app (#3957): one account plays one game in two browsers, then only in one.
const requireFromSdk = createRequire(new URL('../../../packages/sdk/package.json', import.meta.url));
const fakeIndexedDb = requireFromSdk('fake-indexeddb') as Record<string, unknown> & {
  IDBFactory: new () => IDBFactory;
};
const manifest = { saves: true, saveSchema: 1 } as Parameters<ReturnType<typeof saveOptions>['startupRestore']>[0];
const devices = { a: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV', b: 'device_01BX5ZZKBKACTAV9WEVGEMMVRZ' };
const context = { branch: 'main', buildId: ids.build };
const progress = (coins: number) => ({ saveSchemaVersion: 1, data: { coins } });

type Browser = { id: string; storage: IDBFactory; window: EventTarget };
const newBrowser = (id: string): Browser => ({
  id,
  storage: new fakeIndexedDb.IDBFactory(),
  window: new EventTarget(),
});

let cloud: () => Promise<number | undefined>;
const open: PlayerSaves[] = [];

beforeEach(async () => {
  const { app } = await setup();
  const fetch = browserFetch(app);
  vi.stubGlobal('fetch', fetch);
  for (const [name, value] of Object.entries(fakeIndexedDb)) if (name.startsWith('IDB')) vi.stubGlobal(name, value);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  cloud = async () => {
    const response = await fetch(`/api/v1/games/${ids.game}/saves/auto`);
    return response.ok ? ((await response.json()) as { data: { coins: number } }).data.coins : undefined;
  };
});

afterEach(async () => {
  for (const saves of open.splice(0)) saves.dispose();
  await new Promise((resolve) => setTimeout(resolve, 50));
  vi.unstubAllGlobals();
  pushToast.mockClear();
});

/** What the game page does when it opens: start the sync, then restore the save the game begins from. */
async function visit(on: Browser) {
  browser.id = on.id;
  vi.stubGlobal('indexedDB', on.storage);
  vi.stubGlobal('window', on.window);
  const saves = new PlayerSaves({ userId: ids.user, gameId: ids.game, ...context });
  open.push(saves);
  await saves.start();
  const page = saveOptions(
    ids.game,
    { current: undefined },
    { current: false },
    undefined,
    undefined,
    undefined,
    saves,
  );
  const restored = await page.startupRestore(manifest);
  await page.onStartupRestoreSuccess();
  return { saves, coins: (restored?.data as { coins: number } | undefined)?.coins };
}

/** One autosave of the running game. */
const autosave = (on: Browser, saves: PlayerSaves, coins: number) => {
  browser.id = on.id;
  return saves.write(ids.game, 'auto', progress(coins), undefined, context);
};
const reachesCloud = (coins: number) => vi.waitFor(async () => expect(await cloud()).toBe(coins));
const keptOnDevice = (saves: PlayerSaves, coins: number) =>
  vi.waitFor(async () => expect((await saves.local('auto'))?.save.data).toEqual({ coins }));

it('saves on in the second browser by itself when it was opened last', async () => {
  const [a, b] = [newBrowser(devices.a), newBrowser(devices.b)];
  const first = await visit(a);
  await autosave(a, first.saves, 1);
  await reachesCloud(1);
  const second = await visit(b);
  await autosave(a, first.saves, 2);
  await autosave(b, second.saves, 3);
  await reachesCloud(3);
  first.saves.dispose();
  second.saves.dispose();
  const reloaded = await visit(b);
  expect(reloaded.coins).toBe(3);
  await autosave(b, reloaded.saves, 4);
  await reachesCloud(4);
});

/** The player comes back to a page that was left open. */
const comeBack = (to: Browser) => to.window.dispatchEvent(new Event('focus'));
const refusals = () => pushToast.mock.calls.filter(([text]) => text === SAVE_ELSEWHERE).length;

it.each(['opened last', 'left open'] as const)(
  'says once per stretch that saves stay here, and the newer play on the browser %s is not overwritten (#4022)',
  async (newer) => {
    const [a, b] = [newBrowser(devices.a), newBrowser(devices.b)];
    const first = await visit(a);
    await autosave(a, first.saves, 1);
    await reachesCloud(1);
    const second = await visit(b);
    for (const coins of [2, 3]) await autosave(a, first.saves, coins);
    await vi.waitFor(() => expect(refusals()).toBe(1));
    expect(await cloud()).toBe(1);

    // Back on the first browser its waiting save goes up; then the player opens the second one again.
    comeBack(a);
    await reachesCloud(3);
    second.saves.dispose();
    const again = await visit(b);
    expect(again.coins).toBe(3);
    for (const coins of [4, 5]) await autosave(a, first.saves, coins);
    await vi.waitFor(() => expect(refusals()).toBe(2));
    expect(await cloud()).toBe(3);

    // One browser's play reaches the cloud first; the other's older start must not replace it, and stays on its device.
    const [winner, loser] =
      newer === 'opened last'
        ? [
            { on: b, saves: again.saves, coins: 10 },
            { on: a, saves: first.saves, coins: 5 },
          ]
        : [
            { on: a, saves: first.saves, coins: 5 },
            { on: b, saves: again.saves, coins: 10 },
          ];
    if (newer === 'left open') comeBack(a);
    else await autosave(b, again.saves, 10);
    await reachesCloud(winner.coins);
    if (newer === 'left open') await autosave(b, again.saves, 10);
    comeBack(loser.on);
    await vi.waitFor(async () => expect((await loser.saves.local('auto'))?.state).toBe('conflict'));
    expect((await loser.saves.local('auto'))?.save.data).toEqual({ coins: loser.coins });
    expect(await cloud()).toBe(winner.coins);
  },
);

/** The player goes back to the first browser while the second one's game runs on, then reloads the second. */
async function diverge() {
  const [a, b] = [newBrowser(devices.a), newBrowser(devices.b)];
  const first = await visit(a);
  await autosave(a, first.saves, 1);
  await reachesCloud(1);
  const second = await visit(b);
  browser.id = a.id;
  a.window.dispatchEvent(new Event('focus'));
  await autosave(a, first.saves, 2);
  await reachesCloud(2);
  await autosave(b, second.saves, 10);
  await keptOnDevice(second.saves, 10);
  await autosave(a, first.saves, 3);
  await reachesCloud(3);
  first.saves.dispose();
  second.saves.dispose();
  const reloaded = await visit(b);
  expect(reloaded.coins).toBe(10);
  await vi.waitFor(async () => expect((await reloaded.saves.local('auto'))?.state).toBe('conflict'));
  return { b, saves: reloaded.saves };
}

it('asks once which progress to keep when both browsers went on, and overwrites neither', async () => {
  const { b, saves } = await diverge();
  for (const coins of [11, 12]) await expect(autosave(b, saves, coins)).rejects.toThrow('save conflict');
  expect(await cloud()).toBe(3);
  expect(pushToast).toHaveBeenCalledWith(SAVE_CONFLICT);
});

it.each([
  ['this browser', 10],
  ['the cloud', 3],
])('saves again after the player loads the progress from %s, and keeps the other', async (from, chosen) => {
  const { b, saves } = await diverge();
  browser.id = b.id;
  const recovery = saves.recovery!;
  const shown = await recovery.snapshot();
  const source =
    from === 'the cloud'
      ? { kind: 'cloud' as const, revision: shown.cloud!.headRevision }
      : { kind: 'local' as const, key: shown.local[0]!.key };
  const save = await recovery.read(source);
  if (source.kind === 'cloud') await recovery.confirmCloud(save, source.revision);
  else await recovery.confirmLocal(save, source.key);
  await reachesCloud(chosen);
  await autosave(b, saves, 20);
  await reachesCloud(20);

  saves.dispose();
  const later = await visit(b);
  expect(later.coins).toBe(20);
  await autosave(b, later.saves, 21);
  await reachesCloud(21);
  const kept: unknown[] = [];
  for (const { key } of (await later.saves.recovery!.snapshot()).local)
    kept.push(((await later.saves.recovery!.read({ kind: 'local', key })).data as { coins: number }).coins);
  expect(kept).toContain(chosen === 10 ? 3 : 10);
});
