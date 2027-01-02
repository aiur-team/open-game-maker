import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameManifest } from '@ogm/contracts/browser';

import { fakeFrame, mount, setVisibility } from './away-pause.test-fixture';
import type { PlayerSaves } from './player-saves';
import { selectStartupSave } from './startup-save';

const run = { saveSchemaVersion: 1, data: { best: 900, run: { level: 3 } } };
const withoutRun = { saveSchemaVersion: 1, data: { best: 900 } };
const blobs = { id: 'game', saves: true, comeBack: { run: ['run'] } } as unknown as GameManifest;
const MINUTE = 60_000;

/** A save on this device that the cloud does not have yet. */
const unsynced = (save: typeof run) =>
  ({
    resetRecoverySession: vi.fn(),
    forManifest: vi.fn(),
    protectUnversioned: vi.fn(),
    cloudList: () => Promise.resolve({ available: true, value: { slots: [] } }),
    local: () => Promise.resolve({ state: 'queued', save, headRevision: 1 }),
  }) as unknown as PlayerSaves;

/** Starts a page. The function gives what the game gets once it names its run. */
function start(saves?: PlayerSaves, select = selectStartupSave) {
  const options = select({
    scope: { gameId: 'game', buildId: 'b1', playerId: 'u', branch: 'main', unavailable: false, saves },
    room: { current: undefined },
    menu: { current: false },
    awayHold: { current: false },
    openMenu: vi.fn(),
    reportError: vi.fn(),
    restorePlayer: true,
    onSnapshotRestored: vi.fn(),
  });
  return () => options.startupRestore!(blobs);
}

/** What the game gets in a new page, which knows only what this tab stored. */
async function nextPage(saves?: PlayerSaves) {
  vi.resetModules();
  return start(saves, (await import('./startup-save')).selectStartupSave)();
}

/** One page: its frame is there before the game names its run, so it reads the whole save from the note. */
const load = () =>
  mount({
    frame: fakeFrame({ inPlay: true }).controller,
    playerId: 'u',
    scope: { userId: 'u', branch: 'main' },
  });

const left = (minutes: number, buildId = 'b1', save = run) =>
  sessionStorage.setItem(
    'ogm.away.player.["u","game"]',
    JSON.stringify({ buildId, userId: 'u', branch: 'main', save, at: Date.now() - minutes * MINUTE }),
  );

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  cleanup();
  setVisibility('visible'); // A start in a hidden tab waits for this.
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('a game that names its run, whose player leaves before it has written a save (#5368)', () => {
  it.each([
    ['while the page loads', async () => undefined],
    ['after the game started', async () => void (await start()())],
  ])('does not bring back a run that was over, left %s', async (_name, begin) => {
    left(30);
    setVisibility('visible');
    const page = load();
    await begin();
    act(() => setVisibility('hidden'));
    // The browser closes the tab.
    await expect(nextPage()).resolves.toEqual(withoutRun);
    page.unmount();
    load();
    act(() => setVisibility('visible'));
    act(() => setVisibility('hidden'));
    await expect(nextPage()).resolves.toEqual(withoutRun);
  });

  it('brings back a run that was still recent when the page loaded, counted from when they left it', async () => {
    const recent = { saveSchemaVersion: 1, data: { best: 900, run: { level: 5 } } };
    left(8, 'b1', recent);
    setVisibility('visible');
    load();
    act(() => setVisibility('hidden'));
    vi.setSystemTime(Date.now() + 8 * MINUTE);
    await expect(nextPage()).resolves.toEqual(recent);
  });

  it('brings back a run the game wrote after the old one', async () => {
    left(30);
    setVisibility('visible');
    const game = fakeFrame({ inPlay: true });
    const scope = { userId: 'u', branch: 'main' };
    const { rerender, initial } = mount({ frame: game.controller, playerId: 'u', scope, menuOpen: true });
    rerender({ ...initial, menuOpen: false });
    const next = { saveSchemaVersion: 1, data: { best: 900, run: { level: 1 } } };
    game.write(next);
    act(() => setVisibility('hidden'));
    await expect(nextPage()).resolves.toEqual(next);
  });
});

describe('a start that leaves an old run out (#5378)', () => {
  it.each([
    ['in a slow load', 9.5, 1, 'visible'],
    ['in a load behind another tab', 4, 26, 'hidden'],
  ] as const)('does not bring back a run that got too old %s', async (_name, age, wait, visibility) => {
    left(age);
    setVisibility(visibility);
    const restore = start();
    load();
    vi.setSystemTime(Date.now() + wait * MINUTE);
    act(() => setVisibility('visible'));
    await expect(restore()).resolves.toEqual(withoutRun);
    act(() => setVisibility('hidden'));
    await expect(nextPage()).resolves.toEqual(withoutRun);
  });

  it.each([
    ['a new tab', undefined],
    ['another build', 'b0'],
  ])('does not bring it back from the save on this device in %s', async (_name, build) => {
    if (build) left(30, build);
    setVisibility('visible');
    const restore = start(unsynced(run));
    load();
    await expect(restore()).resolves.toEqual(withoutRun);
    act(() => setVisibility('hidden'));
    await expect(nextPage(unsynced(run))).resolves.toEqual(withoutRun);
    // A run the game wrote since is another one.
    const next = { saveSchemaVersion: 1, data: { best: 900, run: { level: 1 } } };
    await expect(nextPage(unsynced(next))).resolves.toEqual(next);
  });

  it.each(['the game writes', 'the player loads under Saves'])(
    'brings back a run that %s, also when it reads the same as the old one',
    async (who) => {
      left(30);
      setVisibility('visible');
      const restore = start();
      const game = fakeFrame({ inPlay: true });
      const scope = { userId: 'u', branch: 'main' };
      const page = mount({ frame: game.controller, playerId: 'u', scope, menuOpen: true });
      await expect(restore()).resolves.toEqual(withoutRun);
      page.rerender({ ...page.initial, menuOpen: false });
      const same = structuredClone(run);
      if (who === 'the game writes') game.write(same);
      else act(() => page.result.current.onSaveSnapshot(same));
      act(() => setVisibility('hidden'));
      await expect(nextPage()).resolves.toEqual(run);
      // Once it is stored, a start in this page gives it back too.
      act(() => page.result.current.onSavePersisted(same));
      left(1);
      await expect(start()()).resolves.toEqual(run);
    },
  );
});
