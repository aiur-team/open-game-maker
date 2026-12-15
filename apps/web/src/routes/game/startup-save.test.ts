import { afterEach, expect, it, vi } from 'vitest';
import type { GameManifest } from '@ogm/contracts/browser';
import { packImportedSave } from '@ogm/contracts/browser';

const api = vi.hoisted(() => ({
  getOptionalSaves: vi.fn(),
  getSave: vi.fn(),
  saveDeviceId: vi.fn(),
  saveReason: vi.fn(),
  tabId: 'tab_test',
}));
vi.mock('../../features/editor/api', () => api);
import { saveOptions } from './startup-save';
import type { PlayerSaves } from './player-saves';

const manifest = { saves: true, saveSchema: 1 } as GameManifest;
afterEach(() => {
  vi.clearAllMocks();
  Reflect.deleteProperty(document, 'visibilityState');
});

it('restores the account-bound offline outbox before trying the cloud', async () => {
  const save = { saveSchemaVersion: 1, data: { level: 9 } };
  const playerSaves = {
    local: vi.fn().mockResolvedValue({ state: 'queued', save, headRevision: 3 }),
    forManifest: vi.fn(),
    cloudList: vi.fn(),
    read: vi.fn(),
  } as unknown as PlayerSaves;
  const options = saveOptions(
    'game',
    { current: undefined },
    { current: false },
    undefined,
    undefined,
    undefined,
    playerSaves,
  );
  await expect(options.startupRestore(manifest)).resolves.toEqual(save);
  expect(playerSaves.cloudList).not.toHaveBeenCalled();
  expect(api.getOptionalSaves).not.toHaveBeenCalled();
});

it('uses a synced cache only when the cloud is offline', async () => {
  const cached = { saveSchemaVersion: 1, data: { level: 4 } };
  const cloud = { saveSchemaVersion: 1, data: { level: 8 } };
  const playerSaves = {
    local: vi.fn().mockResolvedValue({ state: 'cached', save: cached, headRevision: 1 }),
    forManifest: vi.fn(),
    cloudList: vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({
        available: true,
        value: { slots: [{ slotId: 'auto', status: 'ok' }] },
      }),
    read: vi.fn().mockResolvedValue(cloud),
  } as unknown as PlayerSaves;
  const options = saveOptions(
    'game',
    { current: undefined },
    { current: false },
    undefined,
    undefined,
    undefined,
    playerSaves,
  );
  await expect(options.startupRestore(manifest)).resolves.toEqual(cached);
  await expect(options.startupRestore(manifest)).resolves.toEqual(cloud);
});

it('does not restore a local solo save after the player joins a room', async () => {
  let finish!: (value: unknown) => void;
  const playerSaves = {
    local: vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    ),
    forManifest: vi.fn(),
  } as unknown as PlayerSaves;
  const room: { current: string | undefined } = { current: undefined };
  const options = saveOptions('game', room, { current: false }, undefined, undefined, undefined, playerSaves);
  const pending = options.startupRestore(manifest);
  room.current = 'room';
  finish({ state: 'queued', save: { saveSchemaVersion: 1, data: {} }, headRevision: 1 });
  await expect(pending).resolves.toBeUndefined();
});

it('rechecks room membership after asynchronous restore confirmation', async () => {
  let finish!: () => void;
  const playerSaves = {
    confirmRead: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    ),
  } as unknown as PlayerSaves;
  const room: { current: string | undefined } = { current: undefined };
  const options = saveOptions('game', room, { current: false }, undefined, undefined, undefined, playerSaves);
  const pending = options.onStartupRestoreSuccess();
  room.current = 'room';
  finish();
  await expect(pending).rejects.toThrow('room changed during save restore');
});

it('refuses to overwrite an incompatible local outbox save', async () => {
  const playerSaves = {
    local: vi.fn().mockResolvedValue({ state: 'queued', save: { saveSchemaVersion: 3, data: {} }, headRevision: 0 }),
    forManifest: vi.fn(),
  } as unknown as PlayerSaves;
  const options = saveOptions(
    'game',
    { current: undefined },
    { current: false },
    undefined,
    undefined,
    undefined,
    playerSaves,
  );
  await expect(options.startupRestore(manifest)).rejects.toThrow('local save incompatible');
});

it('restores an away snapshot instead of the automatic slot and keeps startup paused', async () => {
  const save = { saveSchemaVersion: 1, data: { level: 7 } };
  const hold = { current: true };
  const options = saveOptions('game', { current: undefined }, { current: false }, { buildId: 'build', save }, hold);
  await expect(options.startupRestore(manifest)).resolves.toEqual(save);
  expect(api.getOptionalSaves).not.toHaveBeenCalled();
  expect(options.resumeAfterStartup()).toBe(false);
  hold.current = false;
  expect(options.resumeAfterStartup()).toBe(true);
});

it('restores imported away progress from the scoped outbox, not JSON session storage', async () => {
  const compatibility = { upstream: 'u', engine: 'e', game: 'g', mods: [], shim: 's', format: 'f', namespace: 'n' };
  const data = await packImportedSave({
    saveSchemaVersion: 1,
    compatibility,
    files: [{ path: 'world', bytes: new Uint8Array([3]) }],
  });
  const save = { saveSchemaVersion: 1, data };
  const playerSaves = {
    local: vi.fn().mockResolvedValue({ state: 'queued', save, headRevision: 1 }),
    forManifest: vi.fn(),
    cloudList: vi.fn(),
  } as unknown as PlayerSaves;
  const away = { buildId: 'build', save: { saveSchemaVersion: 1, data: { 0: 1, 1: 2 } } };
  const options = saveOptions(
    'game',
    { current: undefined },
    { current: false },
    away,
    undefined,
    undefined,
    playerSaves,
  );
  await expect(options.startupRestore({ ...manifest, importedSave: compatibility })).resolves.toEqual(save);
  expect(playerSaves.cloudList).not.toHaveBeenCalled();
});

it('fences an unversioned away snapshot from overwriting a newer cloud head', async () => {
  const save = { saveSchemaVersion: 1, data: { level: 7 } };
  const playerSaves = {
    local: vi.fn().mockResolvedValue(undefined),
    forManifest: vi.fn(),
    protectUnversioned: vi.fn().mockResolvedValue(undefined),
  } as unknown as PlayerSaves;
  const options = saveOptions(
    'game',
    { current: undefined },
    { current: false },
    { buildId: 'build', save },
    undefined,
    undefined,
    playerSaves,
  );
  await expect(options.startupRestore(manifest)).resolves.toEqual(save);
  expect(playerSaves.protectUnversioned).toHaveBeenCalledWith('auto');
});

it('uses a valid auto slot for an away marker with no snapshot while staying paused', async () => {
  const save = { saveSchemaVersion: 1, data: { level: 2 } };
  api.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [{ slotId: 'auto', status: 'ok' }] } });
  api.getSave.mockResolvedValue(save);
  const options = saveOptions(
    'game',
    { current: undefined },
    { current: false },
    { buildId: 'new' },
    { current: true },
  );
  await expect(options.startupRestore(manifest)).resolves.toEqual(save);
  expect(api.getOptionalSaves).toHaveBeenCalledOnce();
  expect(options.resumeAfterStartup()).toBe(false);
});

it('keeps the hold when focus loss was observed before the menu renders', () => {
  expect(
    saveOptions('game', { current: undefined }, { current: false }, undefined, { current: true }).resumeAfterStartup(),
  ).toBe(false);
});

it('does not resume a startup held while the page is hidden', () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  expect(saveOptions('game', { current: undefined }, { current: false }).resumeAfterStartup()).toBe(false);
});
