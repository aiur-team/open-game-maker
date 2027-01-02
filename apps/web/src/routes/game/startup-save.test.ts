import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { saveOptions, selectStartupSave } from './startup-save';
import type { PlayerSaves } from './player-saves';
import type { AwaySnapshot } from './away-pause';
import { markSuccessor, readAway, rememberStored, scopedAway, storageKey, writeAway } from './away-storage';

const manifest = { saves: true, saveSchema: 1 } as GameManifest;
afterEach(() => {
  vi.clearAllMocks();
  Reflect.deleteProperty(document, 'visibilityState');
});

// #4945: a game that never says it was in play comes back without the pause menu, but nothing of its save is lost.
it('hands a game that left from its menus its away save, scores and run included, and starts it at once', async () => {
  const save = { saveSchemaVersion: 1, data: { best: 900, run: { level: 3 } } };
  const options = saveOptions(
    'game',
    { current: undefined },
    { current: false },
    { buildId: 'build', save, inPlay: false },
  );
  await expect(options.startupRestore(manifest)).resolves.toEqual(save);
  expect(options.resumeAfterStartup()).toBe(true);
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

describe('an away snapshot taken on leaving (#5231)', () => {
  const at = (level: number) => ({ saveSchemaVersion: 1, data: { level } });
  const key = storageKey('game', 'user');

  /** The note a reload leaves: level 7, taken from a run that went on from level 6. */
  function start(state: string, stored: number, confirmRead = vi.fn().mockResolvedValue(undefined)) {
    rememberStored(key, at(6));
    const save = at(7);
    markSuccessor(key, save);
    writeAway(key, scopedAway('build', save, 'user', 'main', true));
    const away = readAway('game', 'build', 'user', { userId: 'user', branch: 'main' });
    const playerSaves = {
      local: vi.fn().mockResolvedValue({ state, save: at(stored), headRevision: 3 }),
      forManifest: vi.fn(),
      protectUnversioned: vi.fn().mockResolvedValue(undefined),
      confirmRead,
    };
    const saves = playerSaves as unknown as PlayerSaves;
    const none = { current: undefined };
    const options = saveOptions('game', none, { current: false }, away, undefined, undefined, saves, 'user');
    return { options, playerSaves };
  }

  it.each([
    ['follows the stored save it went on from', 'queued', 6, 0],
    ['leaves the choice to the player when another save was stored since', 'queued', 8, 1],
    ['leaves the choice to the player while two saves still need one', 'conflict', 6, 1],
  ])('%s', async (_name, state, stored, protections) => {
    const { options, playerSaves } = start(state, stored);
    await expect(options.startupRestore(manifest)).resolves.toEqual(at(7));
    expect(playerSaves.protectUnversioned).toHaveBeenCalledTimes(protections);
  });

  it('leaves the choice to the player, with saving on, when another tab saves during the restore', async () => {
    const changed = vi.fn().mockRejectedValue(new Error('local save changed during restore'));
    const { options, playerSaves } = start('queued', 6, changed);
    await options.startupRestore(manifest);
    await expect(options.onStartupRestoreSuccess()).resolves.toBeUndefined();
    expect(playerSaves.protectUnversioned).toHaveBeenCalledOnce();
  });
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

/*
 * OGM's coming-back rule (core 3985): a game that names its run (Blobs: `local`, its match against the computer) gets
 * that run back only while the save is recent; an older save opens at the title with every score and setting kept,
 * and the host's away note never pauses such a game by itself. Kevin saw the pause menu on a new device every start.
 */
describe('coming back to a game that names its run', () => {
  const blobs = { ...manifest, comeBack: { run: ['local'] } } as GameManifest;
  const profile = { settings: { cpuLevel: 2 }, scores: { endless: [900] } };
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  function cloud(data: unknown, savedAt: string) {
    api.getOptionalSaves.mockResolvedValue({
      available: true,
      value: { slots: [{ slotId: 'auto', status: 'ok', savedAt }] },
    });
    api.getSave.mockResolvedValue({ saveSchemaVersion: 1, data });
  }
  const start = (game: GameManifest, away?: AwaySnapshot, releaseAway?: () => void) =>
    saveOptions(
      'game',
      { current: undefined },
      { current: false },
      away,
      { current: away !== undefined },
      undefined,
      undefined,
      undefined,
      releaseAway,
    ).startupRestore(game);

  it('opens a new device at the title from an old save made in the menus', async () => {
    cloud({ profile, match: { phase: 'lobby' } }, minutesAgo(60 * 24 * 2));
    await expect(start(blobs)).resolves.toEqual({ saveSchemaVersion: 1, data: { profile, match: { phase: 'lobby' } } });
  });

  it('drops a finished match from an old save, so it never opens on its result', async () => {
    cloud({ profile, local: { seed: 4, ended: { winner: 0 } } }, minutesAgo(60));
    await expect(start(blobs)).resolves.toEqual({ saveSchemaVersion: 1, data: { profile } });
  });

  it('drops a match that ran on another device an hour ago: the title, scores and settings kept', async () => {
    cloud({ profile, local: { seed: 4 } }, minutesAgo(60));
    await expect(start(blobs)).resolves.toEqual({ saveSchemaVersion: 1, data: { profile } });
  });

  it('hands back a match that was really running two minutes ago on another device', async () => {
    cloud({ profile, local: { seed: 4 } }, minutesAgo(2));
    await expect(start(blobs)).resolves.toEqual({ saveSchemaVersion: 1, data: { profile, local: { seed: 4 } } });
  });

  it('lets the game lengthen the window with validFor', async () => {
    cloud({ profile, local: { seed: 4 } }, minutesAgo(60));
    await expect(start({ ...blobs, comeBack: { run: ['local'], validFor: '1d' } } as GameManifest)).resolves.toEqual({
      saveSchemaVersion: 1,
      data: { profile, local: { seed: 4 } },
    });
  });

  it('keeps an old save whole for a game that names no run', async () => {
    cloud({ profile, local: { seed: 4 } }, minutesAgo(60));
    await expect(start(manifest)).resolves.toEqual({ saveSchemaVersion: 1, data: { profile, local: { seed: 4 } } });
  });

  it('releases the away pause in the same tab and judges the run by when the player left', async () => {
    const releaseAway = vi.fn();
    const save = { saveSchemaVersion: 1, data: { profile, local: { seed: 4 } } };
    await expect(start(blobs, { buildId: 'b', save, at: Date.now() - 30 * 60_000 }, releaseAway)).resolves.toEqual({
      saveSchemaVersion: 1,
      data: { profile },
    });
    expect(releaseAway).toHaveBeenCalledOnce();
    await expect(start(blobs, { buildId: 'b', save, at: Date.now() - 60_000 }, releaseAway)).resolves.toEqual(save);
  });

  /* The game stores its first save only some seconds after the start; a reload before that lost the run (#5231). */
  it.each([
    ['keeps a recent run for a second reload, as old as it is', 1, true],
    ['lets a run go that is over', 30, false],
  ])('%s', async (_name, minutes, kept) => {
    const key = storageKey('game', 'u');
    const save = { saveSchemaVersion: 1, data: { profile, local: { seed: 4 } } };
    const at = Date.now() - minutes * 60_000;
    writeAway(key, { ...scopedAway('b', save, 'u', 'main', true), at });
    const awayHold = { current: false };
    const options = selectStartupSave({
      scope: { gameId: 'game', buildId: 'b', playerId: 'u', branch: 'main', unavailable: false },
      room: { current: undefined },
      menu: { current: false },
      awayHold,
      openMenu: vi.fn(),
      reportError: vi.fn(),
      restorePlayer: true,
      onSnapshotRestored: vi.fn(),
    });
    await options.startupRestore!(blobs);
    expect(awayHold.current).toBe(false);
    const note = readAway('game', 'b', 'u', { userId: 'u', branch: 'main' });
    expect(note).toEqual(kept ? { buildId: 'b', save, at, inPlay: false } : undefined);
  });
});
