import { afterEach, expect, it, vi } from 'vitest';
import type { GameManifest } from '@ogm/contracts/browser';

import { ApiError } from '../../lib/api/client';
import { dismissToast, notifyState } from '../../lib/notify/slice';
import { UnreadableSave } from '../../features/editor/save-api';
import { lendRemount, saveOptions, UNREADABLE_SAVE } from './startup-save';
import type { PlayerSaves } from './player-saves';

/* A save that arrives but cannot be opened (core #4302): the player chooses, and nothing is saved until they do. */

const manifest = { saves: true, saveSchema: 1 } as GameManifest;
const save = { saveSchemaVersion: 1, data: { level: 3 } };

afterEach(() => {
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

function setup() {
  const playerSaves = {
    forManifest: vi.fn(),
    local: vi.fn().mockResolvedValue(undefined),
    cloudList: vi.fn().mockResolvedValue({ available: true, value: { slots: [{ slotId: 'auto', status: 'ok' }] } }),
    read: vi.fn().mockResolvedValue(save),
    keepUnreadable: vi.fn().mockResolvedValue(undefined),
  } as unknown as PlayerSaves & { keepUnreadable: ReturnType<typeof vi.fn>; read: ReturnType<typeof vi.fn> };
  const remount = vi.fn();
  const reportError = vi.fn();
  const room = { current: undefined };
  const options = saveOptions('game', room, { current: false }, undefined, undefined, reportError, playerSaves);
  const withChoices = saveOptions(
    'game',
    room,
    { current: false },
    undefined,
    undefined,
    reportError,
    playerSaves,
    undefined,
    undefined,
    remount,
  );
  return { playerSaves, remount, reportError, options: withChoices, plain: options };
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
  'keeps a network fault on load as it was: %s',
  (error) => {
    const { options, reportError } = setup();
    options.onStartupRestoreError(error);
    expect(notice()).toBeUndefined();
    expect(notifyState().toasts.map(({ text }) => text)).toEqual(['Could not restore save; saving is off']);
    expect(reportError).toHaveBeenCalledWith(error);
  },
);

it('tries the same save again on Try again', async () => {
  const { options, remount, playerSaves } = setup();
  options.onStartupRestoreError(new UnreadableSave('decode-failed'));
  choose('Try again');
  expect(remount).toHaveBeenCalledOnce();
  expect(playerSaves.keepUnreadable).not.toHaveBeenCalled();
  // The next start reads the save as before.
  await expect(options.startupRestore(manifest)).resolves.toEqual(save);
});

it('keeps the save aside before starting over, then starts fresh once', async () => {
  const { options, remount, playerSaves } = setup();
  options.onStartupRestoreError(new UnreadableSave('restore-threw'));
  choose('Start over');
  expect(playerSaves.keepUnreadable).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(remount).toHaveBeenCalledOnce());
  await expect(options.startupRestore(manifest)).resolves.toBeUndefined();
  expect(playerSaves.read).not.toHaveBeenCalled();
  // Only that one start is fresh.
  await expect(options.startupRestore(manifest)).resolves.toEqual(save);
});

it('asks again when the save cannot be kept aside, and never starts fresh over it', async () => {
  const { options, remount, playerSaves } = setup();
  playerSaves.keepUnreadable.mockRejectedValueOnce(new Error('save client closed'));
  options.onStartupRestoreError(new UnreadableSave('decode-failed'));
  choose('Start over');
  await vi.waitFor(() => expect(notice()).toBeDefined());
  expect(remount).not.toHaveBeenCalled();
});

it('reopens the game the screen lent, and takes the notice away with it', () => {
  const { plain } = setup();
  const reopen = vi.fn();
  const giveBack = lendRemount(reopen);
  plain.onStartupRestoreError(new UnreadableSave('decode-failed'));
  choose('Try again');
  expect(reopen).toHaveBeenCalledOnce();
  giveBack();
  expect(notice()).toBeUndefined();
});

it('keeps the old words where it cannot offer a choice', () => {
  const { plain } = setup();
  plain.onStartupRestoreError(new UnreadableSave('decode-failed'));
  expect(notifyState().toasts.map(({ text }) => text)).toEqual(['Could not restore save; saving is off']);
});
