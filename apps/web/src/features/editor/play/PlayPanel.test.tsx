import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import type { EditorCategory, GameManifest } from '@ogm/contracts/browser';

import type { ArenaControls } from '../arena';
import type { GameEditorProps } from '../GameEditor';
import { renderEditor, testCategories } from '../shell/shell.testing';

/* The panel in play (issue 4435, prototypes/ui/editor-play-panel). */

const [arenaPlace, sound] = testCategories as [EditorCategory, EditorCategory];
const categories = [
  { ...arenaPlace, settings: { controls: ['enemy.speed'], actions: [{ id: 'arena.spawn', label: 'Spawn' }] } },
  sound,
];
const editor = {
  play: ['test.still', 'enemy.speed', 'arena.spawn'],
  test: [{ id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false }],
};
const arena = (more: Partial<ArenaControls> = {}) =>
  ({
    ...{ available: true, active: true, playing: true, pending: 0, layout: [], recoveryRequired: false },
    ...{ clear: vi.fn(), close: vi.fn(), tests: { declared: editor.test, values: {}, set: vi.fn() } },
    ...more,
  }) as unknown as ArenaControls;
const frame = (supported = true) =>
  ({
    ...{
      state: () => ({}),
      supports: (name: string) => supported && name !== 'time',
      editorAction: vi.fn(),
      setMode: vi.fn(),
      focusGame: vi.fn(),
    },
  }) as unknown as NonNullable<GameEditorProps['frame']>;

const playing = (more: Parameters<typeof renderEditor>[0] = {}) =>
  renderEditor({
    ...{ categories, bar: { playing: true }, manifest: { editor } as unknown as GameManifest },
    ...{ arena: arena(), frame: frame() },
    ...more,
  });
const panel = () => within(screen.getByRole('region', { name: 'Play settings' }));
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Play settings' }));

beforeEach(() => localStorage.clear());

it('is one button until it is opened, then shows only what the game named, in its order', () => {
  playing();
  expect(screen.queryByRole('region', { name: 'Play settings' })).toBeNull();
  open();
  const [first, second] = [panel().getByRole('switch', { name: 'Enemies still' }), panel().getByRole('slider')];
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const buttons = panel().getAllByRole('button');
  expect(buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
    'Fold the play settings',
    'Spawn',
    'Clear all',
  ]);
  expect(screen.queryByRole('navigation', { name: 'Tools' })).toBeNull();
});

it("sends the game's button without leaving play, and gives the keys back to the game", () => {
  vi.useFakeTimers();
  const game = frame();
  const fight = arena();
  playing({ frame: game, arena: fight });
  open();
  const spawn = panel().getByRole('button', { name: 'Spawn' });
  fireEvent.pointerDown(spawn, { pointerId: 3 });
  fireEvent.pointerUp(document.body, { pointerId: 3 });
  fireEvent.click(spawn);
  vi.advanceTimersByTime(1);
  expect(game.editorAction).toHaveBeenCalledExactlyOnceWith('arena.spawn');
  expect(game.setMode).not.toHaveBeenCalled();
  expect(game.focusGame).toHaveBeenCalledOnce();
  fireEvent.click(panel().getByRole('button', { name: 'Clear all' }));
  expect(fight.clear).toHaveBeenCalledOnce();
  vi.useRealTimers();
});

it('has no switches outside a fight, no buttons online or in a build without them, and is absent when nothing is left', () => {
  const view = playing({ arena: arena({ playing: false }) });
  open();
  expect(panel().queryByRole('switch')).toBeNull();
  expect(panel().queryByRole('button', { name: 'Clear all' })).toBeNull();
  expect(panel().getByRole('button', { name: 'Spawn' })).toBeVisible();
  view.update({ arena: arena({ available: false }) });
  expect(panel().getAllByRole('button')).toHaveLength(1);
  expect(panel().getByRole('slider')).toBeVisible();
  view.update({ arena: arena({ playing: false }), frame: frame(false) });
  expect(panel().queryByRole('button', { name: 'Spawn' })).toBeNull();
  view.unmount();

  playing({ manifest: { editor: { test: editor.test } } as unknown as GameManifest });
  expect(screen.queryByRole('button', { name: 'Play settings' })).toBeNull();
});

it('compares a changed setting while playing alone, and not in a room', () => {
  const session = { doc: { schemaVersion: 1, globals: { 'enemy.speed': 9 }, entities: {} } };
  const game = { ...frame(), applyDesign: vi.fn() };
  const view = playing({
    ...{ session, frame: game, defaults: { schemaVersion: 1, globals: {}, entities: {} } },
  } as never);
  open();
  const compare = panel().getByRole('button', { name: 'Compare' });
  fireEvent.pointerDown(compare, { button: 0 });
  fireEvent.pointerUp(window);
  const speeds = game.applyDesign.mock.calls.map(([, doc]) => doc.globals['enemy.speed']);
  expect(speeds).toHaveLength(2);
  expect(speeds[0]).not.toBe(9);
  expect(speeds[1]).toBe(9);
  view.update({ arena: arena({ available: false }) });
  expect(panel().queryByRole('button', { name: 'Compare' })).toBeNull();
});

it.each([
  ['the panel is folded by another finger', () => fireEvent.click(screen.getByRole('button', { name: /^Fold/ }))],
  ['a room opens', (view: ReturnType<typeof playing>) => view.update({ arena: arena({ available: false }) })],
])('ends Compare when %s while it is held', (_when, leave) => {
  const session = { doc: { schemaVersion: 1, globals: { 'enemy.speed': 9 }, entities: {} } };
  const game = { ...frame(), applyDesign: vi.fn() };
  const view = playing({
    ...{ session, frame: game, defaults: { schemaVersion: 1, globals: {}, entities: {} } },
  } as never);
  open();
  fireEvent.pointerDown(panel().getByRole('button', { name: 'Compare' }), { button: 0 });
  leave(view);
  const speeds = game.applyDesign.mock.calls.map(([, doc]) => doc.globals['enemy.speed']);
  expect(speeds).toHaveLength(2);
  expect(speeds[1]).toBe(9);
});

it('asks Discard or Keep once the play changed something, here and in the gear, and only a creator can discard', () => {
  const change = { control: 'enemy.speed', targets: 'global' } as const;
  const view = playing();
  open();
  expect(panel().queryByRole('button', { name: 'Discard' })).toBeNull();
  const { play } = view.sessionStore.getState();
  expect(play).toMatchObject({ runs: true });
  const step = {
    ...{ label: 'Change', patches: [], inverse: [], doc: view.sessionStore.getState().doc, play: play!.id },
    commands: [{ op: 'set' as const, ...change, value: 1 }],
    inverseCommands: [{ op: 'set' as const, ...change, value: 4 }],
  };
  const edit = vi.fn();
  view.sessionStore.setState({ line: [step], edit });
  view.update();
  fireEvent.click(panel().getByRole('button', { name: 'Discard' }));
  expect(edit).toHaveBeenCalledOnce();
  view.sessionStore.setState({ readOnly: true });
  view.update();
  expect(panel().getByRole('button', { name: 'Discard' })).toBeDisabled();
  view.sessionStore.setState({ readOnly: false });

  view.update({ bar: { ...view.shell.bar, playing: false } });
  expect(view.sessionStore.getState().play).toEqual({ id: play!.id, runs: false });
  expect(screen.queryByRole('region', { name: 'Play settings' })).toBeNull();
});
