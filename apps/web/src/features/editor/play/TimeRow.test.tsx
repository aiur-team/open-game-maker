import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { setPlayMode, startGamepadPoller } from '../../../lib/input/gamepad';
import type { ArenaControls } from '../arena';
import type { GameEditorProps } from '../GameEditor';
import { renderEditor } from '../shell/shell.testing';

/* Pause, one step and slow motion in play (issue 4441, prototypes/ui/editor-time). */

const arena = (available = true) =>
  ({
    ...{ available, active: true, playing: true, pending: 0, layout: [], recoveryRequired: false },
    ...{ clear: vi.fn(), close: vi.fn(), tests: { declared: [], values: {}, set: vi.fn() } },
  }) as unknown as ArenaControls;
const frame = (names: readonly string[] = ['time']) => {
  const setTime = vi.fn<(rate: number, step?: number) => boolean>(() => true);
  const focusGame = vi.fn();
  const controller = { state: () => ({}), supports: (name: string) => names.includes(name), setTime, focusGame };
  return Object.assign(controller as unknown as NonNullable<GameEditorProps['frame']>, { setTime, focusGame });
};
const play = (more: Parameters<typeof renderEditor>[0] = {}) =>
  renderEditor({
    bar: { playing: true },
    manifest: { editor: { play: ['enemy.speed'] } } as unknown as GameManifest,
    arena: arena(),
    ...more,
  });
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const speeds = () =>
  within(screen.getByRole('group', { name: 'Speed' }))
    .getAllByRole('button', { pressed: true })
    .map((pressed) => pressed.getAttribute('aria-label'));

beforeEach(() => localStorage.clear());
afterEach(() => {
  setPlayMode(false);
  vi.unstubAllGlobals();
});

it('stops the game beside the folded button, and it goes on as fast as before', () => {
  const game = frame();
  play({ frame: game });
  press('Pause');
  expect(game.setTime).toHaveBeenLastCalledWith(0);
  expect(document.activeElement).toBe(button('Go on'));
  expect(game.focusGame).not.toHaveBeenCalled();
  press('Play settings');
  expect(speeds()).toEqual(['Full speed']);
  press('Quarter speed');
  expect(game.setTime, 'it still stands').toHaveBeenLastCalledWith(0);
  press('One step');
  expect(game.setTime).toHaveBeenLastCalledWith(0, 1);
  press('Go on');
  expect(game.setTime).toHaveBeenLastCalledWith(0.25);
  expect(game.focusGame).toHaveBeenCalledOnce();
  expect(speeds()).toEqual(['Quarter speed']);
  expect(screen.queryByRole('button', { name: 'One step' })).toBeNull();
});

it('plays at full speed again after the editor', () => {
  const game = frame();
  const { update, shell } = play({ frame: game });
  const show = (playing: boolean) => update({ bar: { ...shell.bar, playing } });
  press('Play settings');
  press('Half speed');
  show(false);
  expect(game.setTime.mock.calls).toEqual([[0.5], [1]]);
  show(true);
  expect(speeds()).toEqual(['Full speed']);
  show(false);
  expect(game.setTime, 'nothing to put back').toHaveBeenCalledTimes(2);
});

it.each([
  ['a build that cannot', { frame: frame(['test']) }],
  ['a room', { frame: frame(), arena: arena(false) }],
  ['a game that names nothing for play', { frame: frame(), manifest: {} as GameManifest }],
])('is not there in %s', (_, more) => {
  play(more);
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
});

it('gives the controller to the editor only while the game stands still', () => {
  const pad = {
    index: 0,
    id: 'pad',
    axes: [0, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
  };
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { getGamepads: () => [pad] }));
  const waiting: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => waiting.push(callback));
  const tick = () => waiting.splice(0).forEach((callback) => callback(performance.now()));
  const stop = startGamepadPoller();
  setPlayMode(true);
  const game = frame();
  play({ frame: game });
  const keys: string[] = [];
  const hear = ({ key }: KeyboardEvent) => void keys.push(key);
  window.addEventListener('keydown', hear, true);
  const right = () => {
    for (const pressed of [true, false]) {
      pad.buttons[15] = { pressed, value: Number(pressed) };
      tick();
    }
  };
  right();
  expect(keys).toEqual([]);
  press('Pause');
  right();
  expect(keys).toEqual(['ArrowRight']);
  press('Go on');
  right();
  expect(keys).toEqual(['ArrowRight']);
  window.removeEventListener('keydown', hear, true);
  stop();
});
