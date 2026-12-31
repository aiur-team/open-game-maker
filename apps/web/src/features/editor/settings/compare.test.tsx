import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc, Patch } from '@ogm/contracts/browser';

import type { GameFrameController } from '../frame';
import { renderEditor } from '../shell/shell.testing';
import Settings from '../slots/settings';

const slide = (id: string, label: string, value: number, extra = {}) =>
  ({
    ...{ id, label, scope: 'global', path: `/globals/${id}`, default: value, ...extra },
    widget: { kind: 'slider', min: 0, max: 20 },
  }) as unknown as ControlDecl;
const speed = slide('foe.speed', 'Speed', 1);
const health = slide('foe.health', 'Health', 3, { applies: 'next' });
const floor = slide('run.floor', 'First floor', 1, { applies: 'restart' });
const doc = (globals: Record<string, unknown>) => ({ schemaVersion: 1, globals, entities: {} }) as DesignDoc;
type Sent = [rev: number, doc: DesignDoc, patches: Patch[]];

/** The gear with these settings, over a game that players have with 2 for the speed. */
function open(controls: ControlDecl[], globals: Record<string, unknown>) {
  const applyDesign = vi.fn<(...sent: Sent) => void>();
  const onCommand = vi.fn();
  const onPanelRevert = vi.fn();
  const editor = renderEditor({
    categories: [
      {
        ...{ id: 'foes', label: 'Foes', icon: 'sliders', settings: { controls: controls.map(({ id }) => id) } },
        subcategories: [{ id: 'run', label: 'Run', kind: 'controls', controls: [] }],
      },
    ],
    manifest: { controls, editor: { next: 'Next floor' } } as never,
    slots: { settings: Settings },
    session: { doc: doc(globals) } as never,
    defaults: doc({ 'foe.speed': 2 }),
    frame: { applyDesign, state: () => ({}) } as unknown as GameFrameController,
    ...{ onCommand, onPanelRevert, onPanelSave: vi.fn() },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  applyDesign.mockClear();
  return {
    ...{ editor, applyDesign, onCommand, onPanelRevert },
    speeds: () => applyDesign.mock.calls.map(([, sent]) => sent.globals['foe.speed']),
    /** Another change is saved. */
    save(globals: Record<string, unknown>) {
      act(() => editor.sessionStore.setState({ doc: doc(globals), headRev: 9 }));
      editor.update();
    },
  };
}
const compare = () => screen.getByRole('button', { name: 'Compare' });
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
const rows = () => screen.getAllByRole('slider').map((one) => one.getAttribute('aria-label'));
const show = (name: string) => within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name });

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

it('plays what players have while it is held, then the creator’s own again, and saves nothing', () => {
  const { applyDesign, onCommand, speeds, editor } = open([speed, health], { 'foe.speed': 7, 'foe.health': 9 });
  const before = editor.sessionStore.getState();
  fireEvent.pointerDown(compare(), { button: 0 });
  expect(compare()).toHaveAttribute('aria-pressed', 'true');
  expect(slider('Speed')).toMatchObject({ value: '2', disabled: true });
  expect(screen.queryByRole('button', { name: 'Reset Speed' })).toBeNull();
  /* It counts from the next floor, so it stays. */
  expect(slider('Health').value).toBe('9');
  fireEvent.pointerUp(window);
  expect(slider('Speed')).toMatchObject({ value: '7', disabled: false });
  expect(speeds()).toEqual([2, 7]);
  expect(applyDesign.mock.calls.map(([, sent]) => sent.globals['foe.health'])).toEqual([9, 9]);
  expect(applyDesign.mock.calls.map(([, , patches]) => patches)).toEqual([
    [{ op: 'replace', path: ['globals', 'foe.speed'], value: 2 }],
    [{ op: 'replace', path: ['globals', 'foe.speed'], value: 7 }],
  ]);
  expect(onCommand).not.toHaveBeenCalled();
  expect(editor.sessionStore.getState()).toBe(before);
});

it.each([
  ['the pointer is taken away', () => fireEvent.pointerCancel(window)],
  ['the window is left', () => fireEvent.blur(window)],
  [
    'the page is hidden',
    () => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
    },
  ],
  ['the panel closes', () => fireEvent.click(screen.getByRole('button', { name: 'Run' }))],
])('gives the creator’s values back once when %s', (_when, stop) => {
  const { speeds } = open([speed], { 'foe.speed': 7 });
  fireEvent.pointerDown(compare(), { button: 0 });
  stop();
  fireEvent.pointerUp(window);
  expect(speeds()).toEqual([2, 7]);
});

it('goes back to the newest design when a change was saved meanwhile', () => {
  const { applyDesign, save, speeds } = open([speed], { 'foe.speed': 7 });
  fireEvent.pointerDown(compare(), { button: 0 });
  save({ 'foe.speed': 7, other: 1 });
  expect(speeds()).toEqual([2, 2]);
  fireEvent.pointerUp(window);
  const [rev, sent, patches] = applyDesign.mock.lastCall!;
  expect(rev).toBe(9);
  expect(sent.globals).toEqual({ 'foe.speed': 7, other: 1 });
  expect(patches).toMatchObject([{ value: 7 }]);
});

it('takes a value out again that was undone meanwhile', () => {
  const { applyDesign, save } = open([speed], { 'foe.speed': 7 });
  fireEvent.pointerDown(compare(), { button: 0 });
  save({});
  save({ 'foe.speed': 7 });
  fireEvent.pointerUp(window);
  expect(applyDesign.mock.lastCall?.[1].globals).toEqual({ 'foe.speed': 7 });
});

it('is off without a change that shows at once', () => {
  const { applyDesign } = open([speed, health, floor], { 'foe.speed': 2, 'foe.health': 9, 'run.floor': 4 });
  expect(compare()).toBeDisabled();
  expect(screen.getByText('Next floor')).toBeVisible();
  expect(screen.getByText('Restart')).toBeVisible();
  expect(applyDesign).not.toHaveBeenCalled();
});

it('is held by a key, and pressed on and off by a controller', () => {
  const { speeds } = open([speed], { 'foe.speed': 7 });
  for (const key of [' ', 'Enter']) {
    fireEvent.keyDown(compare(), { key });
    fireEvent.keyDown(compare(), { key, repeat: true });
    fireEvent.keyUp(compare(), { key });
  }
  expect(speeds()).toEqual([2, 7, 2, 7]);
  act(() => compare().click());
  expect(compare()).toHaveAttribute('aria-pressed', 'true');
  act(() => compare().click());
  expect(speeds()).toEqual([2, 7, 2, 7, 2, 7]);
});

const advanced = { tier: 'advanced' };
/** Seven settings in two groups. The speeds are advanced. */
const long = [
  slide('scout.health', 'Scout health', 1, { group: 'Scout' }),
  slide('scout.speed', 'Scout speed', 1, { group: 'Scout', ...advanced }),
  slide('brute.health', 'Brute health', 1, { group: 'Brute' }),
  slide('brute.speed', 'Brute speed', 1, { group: 'Brute', ...advanced }),
  slide('scout.damage', 'Scout damage', 1, { group: 'Scout' }),
  slide('brute.damage', 'Brute damage', 1, { group: 'Brute' }),
  slide('all.count', 'How many', 1),
];

it('opens a long list with its basic settings, and counts and reverts what it hides', () => {
  const { onPanelRevert, save } = open(long, { 'brute.speed': 4 });
  expect(rows()).toEqual(['How many', 'Scout health', 'Scout damage', 'Brute health', 'Brute damage']);
  expect(screen.getAllByRole('heading', { level: 3 }).map((one) => one.textContent)).toEqual(['Scout', 'Brute']);
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(onPanelRevert.mock.lastCall![0]).toMatchObject([{ context: { control: { id: 'brute.speed' } } }]);
  fireEvent.click(show('All'));
  expect(rows()).toHaveLength(7);
  fireEvent.click(show('Changed1'));
  expect(rows()).toEqual(['Brute speed']);
  /* With nothing changed there is nothing to see, so it is back where it opened. */
  save({});
  expect(show('Changed')).toBeDisabled();
  expect(show('Basic')).toHaveAttribute('aria-pressed', 'true');
});

it('has no filter for a short list', () => {
  open(long.slice(0, 5), {});
  expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
  expect(rows()).toHaveLength(5);
});

it('has no Basic where nothing is advanced', () => {
  open(
    Array.from({ length: 13 }, (_, index) => slide(`list.s${index}`, `Setting ${index}`, 1)),
    {},
  );
  expect(within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button')).toHaveLength(2);
  expect(rows()).toHaveLength(13);
});
