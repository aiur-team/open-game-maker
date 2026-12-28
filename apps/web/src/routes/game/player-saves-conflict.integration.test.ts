import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Outbox } from '@gm/sdk/saves';
import { packImportedSave, unpackImportedSave, type SaveData } from '@ogm/contracts/browser';
import { PlayerSaves } from './player-saves';
import type { SaveManifest } from './save-read';
import type { SaveRecoverySource } from './save-recovery';

const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../../lib/notify/slice', () => ({ pushToast }));

const scope = { userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' };
const context = { branch: 'main', buildId: 'build_one' };
const progress = (coins: number) => ({ saveSchemaVersion: 1, data: { coins } });
const coins = (save: SaveData<unknown> | undefined) => (save?.data as { coins: number } | undefined)?.coins;

/** The versions of one save. Like the server, a write has to name the newest, and only the last five can be read. */
let cloud: { body: Uint8Array<ArrayBuffer>; headers: Headers }[];
const inCloud = () => cloud.map(({ body }) => coins(JSON.parse(new TextDecoder().decode(body)) as SaveData<unknown>));
const visits: PlayerSaves[] = [];
const visit = (manifest: SaveManifest = { saveSchema: 1 }) => {
  const saves = new PlayerSaves(scope).forManifest(manifest);
  visits.push(saves);
  return saves;
};

beforeEach(() => {
  const requireFromSdk = createRequire(resolve(process.cwd(), '../../packages/sdk/package.json'));
  for (const [name, value] of Object.entries(requireFromSdk('fake-indexeddb') as Record<string, unknown>))
    if (name === 'indexedDB' || name.startsWith('IDB')) vi.stubGlobal(name, value);
  cloud = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname, searchParams } = new URL(input, 'https://ogm.test');
      if (pathname.endsWith('/lease')) return Response.json({ expiresAt: 'later' });
      if (init?.method === 'PUT') {
        const headRevision = cloud.length;
        const headers = new Headers(init.headers);
        if (Number(headers.get('if-match')) !== headRevision) return Response.json({ headRevision }, { status: 409 });
        headers.set('x-save-revision', String(headRevision + 1));
        cloud.push({ body: new Uint8Array(gunzipSync(new Uint8Array(init.body as ArrayBuffer))), headers });
        return Response.json({ revision: headRevision + 1 });
      }
      if (pathname.endsWith('/auto')) {
        const revision = Number(searchParams.get('revision') ?? cloud.length);
        const { body, headers } = cloud[revision - 1]!;
        return revision > cloud.length - 5 ? new Response(body, { headers }) : new Response(null, { status: 404 });
      }
      const [head, ...earlier] = cloud.map((_, index) => ({ revision: index + 1, status: 'ok' })).reverse();
      const slot = { ...scope, slotId: 'auto', kind: 'auto', headRevision: head?.revision, status: 'ok' };
      return Response.json({ slots: head ? [{ ...slot, earlierRevisions: earlier.slice(0, 4) }] : [] });
    }),
  );
});
afterEach(async () => {
  for (const saves of visits.splice(0)) saves.dispose();
  await Outbox.deleteDatabase('ogm-saves-v2');
  vi.unstubAllGlobals();
  pushToast.mockClear();
});

/** 7 coins reached the cloud. Then a visit that never read them saved 3, which the cloud refuses, and later 12. */
async function stuckDevice(make: (coins: number) => SaveData<unknown> = progress, manifest?: SaveManifest) {
  await visit(manifest).write('game_one', 'auto', make(7), 0, context);
  await vi.waitFor(() => expect(cloud).toHaveLength(1));
  const wrong = visit(manifest);
  await wrong.write('game_one', 'auto', make(3), 0, context);
  await vi.waitFor(async () => expect((await wrong.local('auto'))?.state).toBe('conflict'));
  // By now the app has read the list again, so this one names the newest version. It still cannot be sent.
  await expect(wrong.write('game_one', 'auto', make(12), 1, context)).rejects.toThrow('save conflict');
  expect(cloud).toHaveLength(1);
}

async function openStuckDevice() {
  await stuckDevice();
  const saves = visit();
  await saves.start();
  const local = await saves.local('auto');
  expect([local?.state, coins(local?.save)]).toEqual(['conflict', 12]);
  const recovery = saves.recovery!;
  expect(recovery).toBeDefined();
  return { saves, recovery, shown: await recovery.snapshot() };
}

/** What the page does when the player presses Load. */
async function load(saves: PlayerSaves, source: SaveRecoverySource) {
  const recovery = saves.recovery!;
  const save = await recovery.read(source);
  if (source.kind === 'cloud') await recovery.confirmCloud(save, source.revision);
  else await recovery.confirmLocal(save, source.key);
  return coins(save);
}

/** The coins in every save that this device keeps beside the player's current one. */
async function copies(saves: PlayerSaves) {
  const { local } = await saves.recovery!.snapshot();
  const found: unknown[] = [];
  for (const { key } of local) found.push(coins(await saves.recovery!.read({ kind: 'local', key })));
  return found;
}

it('offers every save on this device next to the one in the cloud, and chooses none itself', async () => {
  const { saves, shown } = await openStuckDevice();
  expect(pushToast).toHaveBeenCalledWith(expect.stringContaining('Choose one: Menu > More > Saves'));
  expect(shown.cloud?.headRevision).toBe(1);
  expect(shown.local.every(({ conflict }) => conflict)).toBe(true);
  expect(await copies(saves)).toEqual([12, 3]);
  expect(inCloud()).toEqual([7]);
});

it.each([
  ['this device', 12, [7, 12], [12, 7, 3]],
  ['the cloud', 7, [7], [12, 3]],
])(
  'saves again after the player loads the one from %s, and never loses another',
  async (from, chosen, stored, kept) => {
    const { saves, shown } = await openStuckDevice();
    const source: SaveRecoverySource =
      from === 'the cloud' ? { kind: 'cloud', revision: 1 } : { kind: 'local', key: shown.local[0]!.key };
    expect(await load(saves, source)).toBe(chosen);
    await vi.waitFor(() => expect(inCloud()).toEqual(stored));

    // Six more saves, so that the cloud has forgotten what it had before.
    for (const later of [21, 22, 23, 24, 25, 26]) {
      await saves.write('game_one', 'auto', progress(later), undefined, context);
      await vi.waitFor(() => expect(inCloud().at(-1)).toBe(later));
    }
    const next = visit();
    await next.start();
    const local = await next.local('auto');
    expect([local?.state, coins(local?.save)]).toEqual(['cached', 26]);
    expect((await next.recovery!.snapshot()).local.some(({ conflict }) => conflict)).toBe(false);
    expect((await copies(next)).sort()).toEqual([...kept].sort());
  },
);

it('lets the player choose although the game saved once more behind the open page', async () => {
  const { saves } = await openStuckDevice();
  await expect(saves.write('game_one', 'auto', progress(15), 1, context)).rejects.toThrow('save conflict');
  expect(await load(saves, { kind: 'cloud', revision: 1 })).toBe(7);
  await saves.write('game_one', 'auto', progress(20), undefined, context);
  await vi.waitFor(() => expect(inCloud()).toEqual([7, 20]));
  expect((await copies(saves)).sort()).toEqual([12, 15, 3]);
});

it('syncs an imported game again after the player loads the save from the cloud', async () => {
  const importedSave = { upstream: 'u', engine: 'e', game: 'g', mods: [], shim: 's', format: 'f', namespace: 'main' };
  const pack = async (coins: number) => ({
    saveSchemaVersion: 1,
    data: await packImportedSave({
      saveSchemaVersion: 1,
      compatibility: importedSave,
      files: [{ path: 'coins', bytes: Uint8Array.of(coins) }],
    }),
  });
  const packed = new Map(await Promise.all([7, 3, 12, 20].map(async (coins) => [coins, await pack(coins)] as const)));
  const manifest = { saveSchema: 1, importedSave };
  await stuckDevice((coins) => packed.get(coins)!, manifest);

  const saves = visit(manifest);
  await saves.start();
  expect((await saves.local('auto'))?.state).toBe('conflict');
  expect((await saves.recovery!.snapshot()).local.map(({ conflict }) => conflict)).toEqual([true, true]);
  await load(saves, { kind: 'cloud', revision: 1 });
  await saves.write('game_one', 'auto', packed.get(20)!, undefined, context);
  await vi.waitFor(() => expect(cloud).toHaveLength(2));
  expect((await unpackImportedSave(cloud[1]!.body)).files[0]!.bytes).toEqual(Uint8Array.of(20));
});

it('goes back to an earlier version from the cloud and saves on from there', async () => {
  const { saves } = await openStuckDevice();
  await load(saves, { kind: 'cloud', revision: 1 });
  await saves.write('game_one', 'auto', progress(20), undefined, context);
  await vi.waitFor(() => expect(inCloud()).toEqual([7, 20]));
  expect(await load(saves, { kind: 'cloud', revision: 1 })).toBe(7);
  await vi.waitFor(() => expect(inCloud()).toEqual([7, 20, 7]));
  expect(await copies(saves)).toContain(20);
});

it('changes nothing while the cloud cannot be reached', async () => {
  const { recovery, shown } = await openStuckDevice();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Promise.reject(new TypeError('offline'))),
  );
  await expect(recovery.read({ kind: 'local', key: shown.local[0]!.key })).rejects.toThrow();
  expect((await recovery.snapshot()).local.map(({ conflict }) => conflict)).toEqual([true, true]);
});

it('changes nothing for a player without a conflict', async () => {
  for (const [visits, amount] of [7, 9, 12].entries()) {
    const saves = visit();
    await saves.start();
    const local = await saves.local('auto');
    expect([local?.state, coins(local?.save)]).toEqual(visits ? ['cached', inCloud().at(-1)] : [undefined, undefined]);
    if (visits) {
      expect(coins(await saves.read('game_one', 'auto'))).toBe(inCloud().at(-1));
      await saves.confirmRead('auto');
    }
    await saves.write('game_one', 'auto', progress(amount - 1), visits * 2, context);
    await vi.waitFor(() => expect(inCloud().at(-1)).toBe(amount - 1));
    await saves.write('game_one', 'auto', progress(amount), undefined, context);
    await vi.waitFor(() => expect(inCloud().at(-1)).toBe(amount));
    expect(saves.recovery).toBeUndefined();
  }
  expect(inCloud()).toEqual([6, 7, 8, 9, 11, 12]);
  expect(pushToast).not.toHaveBeenCalled();
});
