import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import type { ArenaControls } from '../arena';
import type { GameEditorProps } from '../GameEditor';
import { renderEditor } from '../shell/shell.testing';

/* The same play again, and the moments of the game (issue 4453, prototypes/ui/editor-time). */

const toast = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/notify/slice', async (original) => ({ ...(await original<object>()), pushToast: toast }));

const go = vi.hoisted(() => vi.fn());
vi.mock('../scenes/go-to', () => ({ useGoTo: () => go }));

const arena = (more: Partial<ArenaControls> = {}) =>
  ({
    ...{ available: true, active: false, playing: false, pending: 0, layout: [], recoveryRequired: false },
    ...{
      clear: vi.fn(),
      again: vi.fn(),
      leave: vi.fn(),
      close: vi.fn(),
      tests: { declared: [], values: {}, set: vi.fn() },
    },
    ...more,
  }) as unknown as ArenaControls;
const frame = (names: readonly string[] = ['mark'], ok = true) => {
  const startAt = vi.fn(() => Promise.resolve({ ok }));
  const mark = vi.fn(() => Promise.resolve({ ok: true }));
  const focusGame = vi.fn();
  const supports = (name: string) => names.includes(name);
  const controller = { state: () => ({}), supports, startAt, mark, focusGame };
  return Object.assign(controller as unknown as NonNullable<GameEditorProps['frame']>, { startAt, mark, focusGame });
};
const play = (manifest: object, more: Parameters<typeof renderEditor>[0] = {}) =>
  renderEditor({
    ...{ bar: { playing: true }, manifest: manifest as GameManifest, arena: arena(), frame: frame([]) },
    ...more,
  });
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const names = () =>
  within(screen.getByRole('region', { name: 'Go to' }))
    .getAllByRole('button')
    .map((row) => row.getAttribute('aria-label') ?? row.textContent);

beforeEach(() => localStorage.clear());
afterEach(() => vi.clearAllMocks());

it('goes to a moment the game names, and back to the own game', () => {
  const moments = [
    { scenario: 'goblins/first', label: 'First goblins' },
    { scenario: 'boss', label: 'Boss floor' },
  ];
  const { update } = play({ editor: { moments }, scenarios: ['boss', 'agent-slice'] });
  press('Play settings');
  press('Go to');
  expect(document.activeElement, 'a controller goes on from here').toBe(button('Close the list'));
  expect(names()).toEqual(['Close the list', 'My game', 'First goblins', 'Boss floor']);
  expect(button('My game')).toHaveAttribute('aria-current', 'true');
  press('First goblins');
  expect(go).toHaveBeenLastCalledWith({ scenario: 'goblins/first' });
  expect(document.activeElement).toBe(button('Go to'));

  update({ editorSearch: 'mode=edit&scenario=goblins%2Ffirst' });
  press('Go to');
  expect(button('First goblins')).toHaveAttribute('aria-current', 'true');
  press('My game');
  expect(go).toHaveBeenLastCalledWith({});
});

it('lists the scenarios of a game that names no moments, the first twelve until all are asked for', () => {
  play({ scenarios: Array.from({ length: 14 }, (_, index) => `slice-${index + 1}`) });
  press('Play settings');
  press('Go to');
  expect(names()).toHaveLength(14);
  expect(names().slice(1, 3)).toEqual(['My game', 'Slice 1']);
  press('All 14');
  expect(names()).toHaveLength(16);
  expect(screen.queryByRole('button', { name: 'All 14' })).toBeNull();
});

it('starts the fight of the arena again, also in a build that cannot go back', () => {
  const fight = arena({ active: true, playing: true });
  play({ scenarios: ['boss'] }, { arena: fight });
  press('Play settings');
  press('Again');
  expect(fight.again).toHaveBeenCalledOnce();
});

it('goes back to where play began, and hands the keys to the game', async () => {
  const game = frame();
  play({}, { frame: game });
  press('Play settings');
  press('Again');
  expect(game.startAt).toHaveBeenCalledExactlyOnceWith('mark');
  await waitFor(() => expect(game.focusGame).toHaveBeenCalledOnce());
});

it('marks where a game that starts over in play began', () => {
  const [first, next] = [frame(), frame()];
  const { update } = play({}, { frame: first });
  update({ frame: first });
  expect(first.mark).toHaveBeenCalledOnce();
  update({ frame: next });
  expect(next.mark).toHaveBeenCalledOnce();
});

it('leaves the fight before a moment starts the game over', () => {
  const fight = arena({ active: true, playing: true });
  play({ scenarios: ['boss'] }, { arena: fight });
  press('Play settings');
  press('Go to');
  press('Boss');
  expect(fight.leave).toHaveBeenCalledOnce();
  expect(go).toHaveBeenCalledExactlyOnceWith({ scenario: 'boss' });
});

it('says so once where this play could not be marked', async () => {
  play({ scenarios: ['boss'] }, { frame: frame(['mark'], false) });
  press('Play settings');
  await act(async () => press('Again'));
  expect(toast).toHaveBeenCalledExactlyOnceWith('This play cannot start again');
  expect(screen.queryByRole('button', { name: 'Again' })).toBeNull();
});

it.each([
  ['in a build that cannot go back and has no moments', {}, {}],
  ['in a room', { scenarios: ['boss'] }, { arena: arena({ available: false }), frame: frame() }],
])('is not there %s', (_, manifest, more) => {
  play(manifest, more);
  expect(screen.queryByRole('button', { name: 'Play settings' })).toBeNull();
});
