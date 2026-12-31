import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameManifest } from '@ogm/contracts/browser';

import { ApiError } from '../../lib/api/client';
import { dismissToast, notifyState } from '../../lib/notify/slice';
import { UnreadableSave } from '../../features/editor/save-api';
import { SaveNotFetched } from './save-read';
import { lendRemount, saveOptions, selectStartupSave, UNFETCHED_SAVE, UNREADABLE_SAVE } from './startup-save';
import type { PlayerSaves } from './player-saves';

/* A save that arrives but cannot be opened (core #4302): the player chooses, and nothing is saved until they do. */

const manifest = { saves: true, saveSchema: 1 } as GameManifest;
const save = { saveSchemaVersion: 1, data: { level: 3 } };
const remount = vi.fn();
let giveBack: () => void;

beforeEach(() => {
  giveBack = lendRemount(remount);
});

afterEach(() => {
  giveBack();
  remount.mockReset();
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

function setup() {
  const playerSaves = {
    forManifest: vi.fn(),
    resetRecoverySession: vi.fn(),
    local: vi.fn().mockResolvedValue(undefined),
    cloudList: vi.fn().mockResolvedValue({ available: true, value: { slots: [{ slotId: 'auto', status: 'ok' }] } }),
    read: vi.fn().mockResolvedValue(save),
    keepUnreadable: vi.fn().mockResolvedValue(undefined),
  } as unknown as PlayerSaves & { keepUnreadable: ReturnType<typeof vi.fn>; read: ReturnType<typeof vi.fn> };
  const reportError = vi.fn();
  const room = { current: undefined };
  const options = saveOptions('game', room, { current: false }, undefined, undefined, reportError, playerSaves);
  /* What the game screen does on each start. */
  const start = (restorePlayer = true) =>
    selectStartupSave({
      scope: {
        gameId: 'game',
        buildId: 'build',
        playerId: 'user',
        branch: 'main',
        unavailable: false,
        saves: playerSaves,
      },
      room,
      menu: { current: false },
      awayHold: { current: false },
      openMenu: vi.fn(),
      reportError,
      restorePlayer,
      onSnapshotRestored: vi.fn(),
    });
  return { playerSaves, reportError, options, start };
}

const notice = () => notifyState().toasts.find((toast) => toast.text === UNREADABLE_SAVE);
const choose = (label: string) =>
  notice()!
    .choices!.find((choice) => choice.label === label)!
    .choose();

it.each(['decode-failed', 'restore-threw'] as const)(
  'asks the player at once when the save is unreadable (%s), with no "saving is off" toast',
  (reason) => {
    const { options, reportError } = setup();
    options.onStartupRestoreError(new UnreadableSave(reason));
    expect(notice()).toMatchObject({ stays: true });
    expect(notice()!.choices!.map(({ label }) => label)).toEqual(['Try again', 'Start over']);
    expect(notifyState().toasts).toHaveLength(1);
    expect(reportError).toHaveBeenCalledWith(new UnreadableSave(reason));
  },
);

it('asks about a save the game refused, and reports why without the words the game threw', () => {
  const { options, reportError } = setup();
  const refused = Object.assign(new Error('TypeError: cannot read "gold" of {"gold":"lots"}'), {
    code: 'save_restore_failed',
  });
  options.onStartupRestoreError(refused);
  expect(notice()).toBeDefined();
  expect(reportError).toHaveBeenCalledWith(new UnreadableSave('restore-threw'));
  expect(String(reportError.mock.calls[0]![0])).not.toContain('gold');
});

it.each([new TypeError('Failed to fetch'), new ApiError(503, undefined), new Error('save request timed out')])(
  'asks another question for a network fault on load, and never offers to start over: %s',
  (error) => {
    const { options, reportError } = setup();
    options.onStartupRestoreError(new SaveNotFetched(error));
    expect(notice()).toBeUndefined();
    expect(notifyState().toasts.map(({ text, choices }) => [text, choices?.map(({ label }) => label)])).toEqual([
      [UNFETCHED_SAVE, ['Try again', 'Play without it']],
    ]);
    expect(reportError).toHaveBeenCalledWith(error);
  },
);

it('tries the same save again on Try again', async () => {
  const { options, playerSaves, start } = setup();
  options.onStartupRestoreError(new UnreadableSave('decode-failed'));
  choose('Try again');
  expect(remount).toHaveBeenCalledOnce();
  expect(playerSaves.keepUnreadable).not.toHaveBeenCalled();
  // The next start reads the save as before.
  await expect(start().startupRestore!(manifest)).resolves.toEqual(save);
});

it('keeps the save aside before starting over, then starts fresh once', async () => {
  const { options, playerSaves, start } = setup();
  options.onStartupRestoreError(new UnreadableSave('decode-failed', 7));
  choose('Start over');
  expect(playerSaves.keepUnreadable).toHaveBeenCalledExactlyOnceWith(7);
  await vi.waitFor(() => expect(remount).toHaveBeenCalledOnce());
  await expect(start().startupRestore!(manifest)).resolves.toBeUndefined();
  expect(playerSaves.read).not.toHaveBeenCalled();
  // Only that one start is fresh.
  await expect(start().startupRestore!(manifest)).resolves.toEqual(save);
});

it('spends Start over on the next start even when that start opens no save', async () => {
  const { options, playerSaves, start } = setup();
  options.onStartupRestoreError(new UnreadableSave('restore-threw'));
  choose('Start over');
  await vi.waitFor(() => expect(remount).toHaveBeenCalledOnce());
  start(false);
  await expect(start().startupRestore!(manifest)).resolves.toEqual(save);
  expect(playerSaves.read).toHaveBeenCalledOnce();
});

it('asks again when the save cannot be kept aside, and never starts fresh over it', async () => {
  const { options, playerSaves } = setup();
  playerSaves.keepUnreadable.mockRejectedValueOnce(new Error('save client closed'));
  options.onStartupRestoreError(new UnreadableSave('decode-failed'));
  choose('Start over');
  await vi.waitFor(() => expect(notice()).toBeDefined());
  expect(remount).not.toHaveBeenCalled();
});

it('takes the notice away with the game it is about', () => {
  const { options } = setup();
  options.onStartupRestoreError(new UnreadableSave('decode-failed'));
  giveBack();
  expect(notice()).toBeUndefined();
});

it('keeps the old words where it cannot offer a choice', async () => {
  const { options } = setup();
  giveBack();
  options.onStartupRestoreError(new UnreadableSave('decode-failed'));
  expect(notifyState().toasts.map(({ text }) => text)).toEqual(['Could not restore save; saving is off']);
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

it('offers an imported game the same notice and both choices (#4310)', async () => {
  const { options, playerSaves, start } = setup();
  const imported = { ...manifest, importedSave: {} } as GameManifest;
  await options.startupRestore(imported).catch(() => undefined);
  options.onStartupRestoreError(new UnreadableSave('decode-failed', 7));
  expect(notice()!.choices!.map(({ label }) => label)).toEqual(['Try again', 'Start over']);
  expect(notifyState().toasts).toHaveLength(1);
  choose('Start over');
  expect(playerSaves.keepUnreadable).toHaveBeenCalledExactlyOnceWith(7);
  await vi.waitFor(() => expect(remount).toHaveBeenCalledOnce());
  await expect(start().startupRestore!(imported)).resolves.toBeUndefined();
});
