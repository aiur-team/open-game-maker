import type { GameManifest } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';

import { readAway, scopedAway, storageKey, writeAway } from './away-storage';
import { selectStartupSave } from './startup-save';

const blobs = { id: 'blobs', saves: true, comeBack: { run: ['local'] } } as unknown as GameManifest;

it('releases the away pause when the game refuses the run, and never for a start that was replaced', async () => {
  const save = { saveSchemaVersion: 1, data: { local: { seed: 4 } } };
  sessionStorage.setItem(
    'ogm.away.player.["p","game"]',
    JSON.stringify({ buildId: 'b', userId: 'p', branch: 'main', save, at: Date.now() }),
  );
  const awayHold = { current: false };
  const openMenu = vi.fn();
  const begin = () =>
    selectStartupSave({
      scope: { gameId: 'game', buildId: 'b', playerId: 'p', branch: 'main', unavailable: false },
      room: { current: undefined },
      menu: { current: false },
      awayHold,
      openMenu,
      reportError: vi.fn(),
      restorePlayer: true,
      onSnapshotRestored: vi.fn(),
    });
  const first = begin();
  await expect(first.startupRestore!(blobs)).resolves.toEqual(save);
  const second = begin();
  await second.startupRestore!(blobs);
  first.onStartupRestoreError!(new Error('late'));
  expect(awayHold.current).toBe(true);
  second.onStartupRestoreError!(new Error('refused'));
  expect(awayHold.current).toBe(false);
  expect(openMenu).toHaveBeenLastCalledWith(false);
});

/* The game stores its first save only some seconds after the start; a reload before that lost the run (#5231). */
it.each([
  ['keeps a recent run for a second reload, as old as it is', 1, true],
  ['lets a run go that is over', 30, false],
])('%s', async (_name, minutes, kept) => {
  const key = storageKey('game', 'u');
  const save = { saveSchemaVersion: 1, data: { local: { seed: 4 } } };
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
  expect(awayHold.current).toBe(kept); // Under the pause menu (#5229).
  const note = readAway('game', 'b', 'u', { userId: 'u', branch: 'main' });
  expect(note).toEqual(kept ? { buildId: 'b', save, at } : undefined);
});

it('closes its menu once, also when the frame it replaced let go of the hold meanwhile', async () => {
  const save = { saveSchemaVersion: 1, data: { local: { seed: 4 } } };
  writeAway(storageKey('game', 'u'), { ...scopedAway('b', save, 'u', 'main', true), at: Date.now() - 30 * 60_000 });
  const awayHold = { current: false };
  const menu = { current: false };
  const openMenu = vi.fn((open = true) => void (menu.current = open));
  const options = selectStartupSave({
    scope: { gameId: 'game', buildId: 'b', playerId: 'u', branch: 'main', unavailable: false },
    room: { current: undefined },
    menu,
    awayHold,
    openMenu,
    reportError: vi.fn(),
    restorePlayer: true,
    onSnapshotRestored: vi.fn(),
  });
  awayHold.current = false;
  await options.startupRestore!(blobs);
  expect(menu.current).toBe(false);
  // The player left and came back before a late answer of the same start.
  awayHold.current = menu.current = true;
  options.onStartupRestoreError!(new Error('late'));
  expect(awayHold.current && menu.current).toBe(true);
});
