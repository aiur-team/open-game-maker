import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorCommand } from '@ogm/contracts/browser';

import type { GameFrameController } from '../frame';
import { panelChanges } from '../panel-changes';
import { revertPanel } from '../panel-revert';
import type { EditorSessionState } from '../session';
import { renderEditor } from '../shell/shell.testing';
import Settings from '../slots/settings';
import { createIntent, createIntentFrom, replayIntent } from '../transactions';

const declare = (id: string, label: string, widget: unknown, value: unknown, extra = {}) =>
  ({ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value, ...extra }) as unknown as ControlDecl;
const count = (max: number) => ({ kind: 'count', min: 1, max, semantics: 'param' });
/** A puzzle game: its speed by level, as many as it has levels, and the level it starts at. */
const puzzle = [
  declare('rules.levels', 'Levels', count(15), 5, { applies: 'restart' }),
  declare(
    'rules.fall',
    'Fall time',
    { kind: 'curve', min: 2, max: 60, step: 1, shape: 'falling', length: { control: 'rules.levels' }, axis: 'Level' },
    [48, 38, 28, 20, 14],
    { applies: 'restart' },
  ),
  declare('rules.start', 'Start level', count(15), 1, { applies: 'restart', below: { control: 'rules.levels' } }),
];
/** An adventure: how many wait behind each door, of a fixed number of doors, and two limits that touch. */
const adventure = [
  declare(
    'run.foes',
    'Foes',
    { kind: 'curve', min: 1, max: 14, shape: 'rising', length: 4, axis: 'Door' },
    [2, 4, 5, 6],
  ),
  declare('run.least', 'Least', { kind: 'slider', min: 2, max: 60 }, 8, { below: { control: 'run.most' } }),
  declare('run.most', 'Most', { kind: 'slider', min: 2, max: 120 }, 40),
];

function open(controls: ControlDecl[], globals: Record<string, unknown> = {}, more: object = {}) {
  const applyDesign = vi.fn();
  const defaults = { schemaVersion: 1, globals: {}, entities: {} } as never;
  const take = (commands: readonly EditorCommand[], baseValues = {}) => {
    const now = editor.sessionStore.getState();
    const { doc } = createIntent(now.doc, commands, 'Changed', { baseValues });
    act(() => editor.sessionStore.setState({ doc, headRev: now.headRev + 1 }));
    editor.update();
  };
  const onCommands = vi.fn((commands: readonly EditorCommand[], label: string) => {
    void label;
    take(commands);
  });
  const doc = () => editor.sessionStore.getState().doc;
  const editor = renderEditor({
    categories: [
      {
        ...{ id: 'rules', label: 'Rules', icon: 'dice' },
        subcategories: [{ id: 'none', label: 'None', kind: 'controls', controls: [] }],
        settings: { controls: controls.map(({ id }) => id) },
      },
    ] as never,
    manifest: { controls } as never,
    slots: { settings: Settings },
    session: { doc: { schemaVersion: 1, globals, entities: {} } as never },
    defaults,
    frame: { applyDesign, state: () => ({}) } as unknown as GameFrameController,
    onCommands: (make: (now: DesignDoc) => readonly EditorCommand[], label: string) => onCommands(make(doc()), label),
    ...more,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  return { ...editor, applyDesign, onCommands, take };
}
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
const move = (name: string, value: number) => fireEvent.change(slider(name), { target: { value: String(value) } });
const set = (control: string, value: unknown) => ({ op: 'set', control, targets: 'global', value });
const plot = () => document.querySelector('.ogm-curve-plot')!;
/** The plot is 320 x 132 without a layout: ten at each side, and the points in columns between. */
const point = (index: number, of: number, y = 60) => ({
  clientX: 10 + (300 / of) * (index + 0.5),
  clientY: y,
  button: 0,
});

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('saves a length with the curve it cuts as one step', () => {
  const { onCommands } = open(puzzle);
  fireEvent.pointerDown(slider('Levels'));
  for (const levels of [6, 7]) move('Levels', levels);
  fireEvent.pointerUp(slider('Levels'));
  expect(onCommands.mock.calls).toEqual([
    [[set('rules.levels', 7), set('rules.fall', [48, 38, 28, 20, 14, 14, 14])], 'Levels'],
  ]);
  /* The curve only follows: it has no change of its own to put back. */
  expect(screen.getByRole('button', { name: 'Reset Levels' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Reset Fall time' })).toBeNull();
});

/* Passing through a small number must not destroy the values behind it. */
it('saves nothing for a drag that comes back to where it began', () => {
  const { onCommands } = open(puzzle);
  fireEvent.pointerDown(slider('Levels'));
  for (const levels of [2, 1, 5]) move('Levels', levels);
  fireEvent.pointerUp(slider('Levels'));
  expect(onCommands).not.toHaveBeenCalled();
});

it('shows the setting that moves along before anything is saved, and where it came from', () => {
  const { onCommands, applyDesign } = open(adventure);
  fireEvent.pointerDown(slider('Most'));
  move('Most', 6);
  expect(slider('Least').value).toBe('6');
  expect(document.querySelectorAll('.ogm-slider-was')).toHaveLength(1);
  expect(applyDesign.mock.lastCall?.[1].globals).toEqual({ 'run.most': 6, 'run.least': 6 });
  move('Most', 20);
  expect(slider('Least').value).toBe('8');
  expect(document.querySelectorAll('.ogm-slider-was')).toHaveLength(0);
  move('Most', 5);
  fireEvent.pointerUp(slider('Most'));
  expect(onCommands.mock.calls).toEqual([[[set('run.most', 5), set('run.least', 5)], 'Most']]);
  expect(document.querySelectorAll('.ogm-slider-was')).toHaveLength(0);
});

/* A touch must not change the game. */
it('picks a point with a tap, and changes it with a drag that keeps the shape', () => {
  const { onCommands } = open(adventure);
  fireEvent.pointerDown(plot(), point(2, 4));
  fireEvent.pointerMove(plot(), point(2, 4, 57));
  fireEvent.pointerUp(plot());
  expect(slider('Foes, Door 3').value).toBe('5');
  expect(onCommands).not.toHaveBeenCalled();

  fireEvent.pointerDown(plot(), point(1, 4));
  for (const y of [50, 0]) fireEvent.pointerMove(plot(), point(1, 4, y));
  expect(slider('Foes, Door 2').value).toBe('12');
  expect(onCommands).not.toHaveBeenCalled();
  fireEvent.pointerMove(plot(), point(1, 4, 39));
  fireEvent.pointerUp(plot());
  expect(onCommands.mock.calls).toEqual([[[set('run.foes', [2, 7, 7, 7])], 'Foes']]);
});

it('steps from point to point with the keys alone, one undo step for each', async () => {
  const { onCommands } = open(adventure);
  slider('Foes, Door 1').focus();
  for (const value of [3, 4]) move('Foes, Door 1', value);
  const next = screen.getByRole('button', { name: 'Next Door' });
  expect(screen.getByRole('button', { name: 'Door before' })).toBeDisabled();
  /* A controller steps the slider with Left and Right, so Down is the way to the button beside it. */
  fireEvent.keyDown(slider('Foes, Door 1'), { key: 'ArrowDown' });
  expect(next).toHaveFocus();
  fireEvent.click(next);
  move('Foes, Door 2', 5);
  await act(() => vi.advanceTimersByTimeAsync(700));
  expect(onCommands.mock.calls.map(([commands]) => commands)).toEqual([
    [set('run.foes', [4, 4, 5, 6])],
    [set('run.foes', [4, 5, 5, 6])],
  ]);
});

/* Each one would start the match over. */
it('sends the game no step of a setting that counts from a restart', () => {
  const { applyDesign, onCommands } = open(puzzle);
  fireEvent.pointerDown(slider('Fall time, Level 1'));
  for (const value of [50, 55]) move('Fall time, Level 1', value);
  fireEvent.pointerUp(slider('Fall time, Level 1'));
  expect(applyDesign).not.toHaveBeenCalled();
  expect(onCommands).toHaveBeenCalledOnce();
});

it('calls the first point what the game calls it', () => {
  const chain = declare(
    'blobs.chain',
    'Chain power',
    { kind: 'curve', min: 0, max: 9, length: 3, axis: 'Chain', first: 0 },
    [0, 0, 8],
  );
  open([chain]);
  expect(slider('Chain power, Chain 0')).toBeVisible();
});

it('puts a length back together with its curve, and a curve back at the length there is', async () => {
  const doc = {
    ...{ schemaVersion: 1, entities: {} },
    globals: { 'rules.levels': 7, 'rules.fall': [50, 38, 28, 20, 14, 9, 9], 'rules.start': 6 },
  } as never;
  const shipped = { schemaVersion: 1, globals: {}, entities: {} } as never;
  const { changed } = panelChanges({ controls: puzzle, doc, shipped, selectedIds: [] });
  const revert = async (...ids: string[]) => {
    const submit = vi.fn();
    const some = changed.filter(({ context }) => ids.includes(context.control.id));
    await revertPanel({ doc, submit } as unknown as EditorSessionState, some, undefined, puzzle);
    return submit.mock.lastCall![0].doc.globals as unknown;
  };
  expect(await revert('rules.levels')).toEqual({ 'rules.fall': [50, 38, 28, 20, 14], 'rules.start': 5 });
  expect(await revert('rules.fall')).toEqual({
    ...{ 'rules.levels': 7, 'rules.start': 6 },
    'rules.fall': [48, 38, 28, 20, 14, 14, 14],
  });
  expect(await revert('rules.levels', 'rules.fall', 'rules.start')).toEqual({});
});

/* The server saves edits one after the other. The second was made while the first still waited. */
it('works out again what moves along when the design has moved on', () => {
  const sent = vi.fn();
  open(adventure, {}, { onCommands: sent });
  move('Least', 30);
  fireEvent.blur(slider('Least'));
  const [make] = sent.mock.lastCall as [(doc: DesignDoc) => EditorCommand[]];
  const design = (globals: object) => ({ schemaVersion: 1, globals, entities: {} }) as never;
  expect(make(design({}))).toEqual([set('run.least', 30)]);
  const intent = createIntentFrom(design({}), make, 'Least');
  expect(replayIntent(intent, design({ 'run.most': 10 })).doc.globals).toEqual({ 'run.least': 30, 'run.most': 30 });
});

it('keeps a drag to its own finger and its own point', () => {
  const { onCommands } = open(adventure);
  const down = (pointerId: number) => ({ ...point(1, 4), pointerId });
  fireEvent.pointerDown(plot(), down(1));
  fireEvent.pointerMove(plot(), { ...down(1), clientY: 39 });
  fireEvent.pointerDown(slider('Most'), { pointerId: 2 });
  fireEvent.pointerUp(slider('Most'), { pointerId: 2 });
  expect(onCommands).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Next Door' }));
  expect(onCommands.mock.calls).toEqual([[[set('run.foes', [2, 7, 7, 7])], 'Foes']]);
  fireEvent.pointerMove(plot(), { ...down(1), clientY: 20 });
  fireEvent.pointerUp(plot(), { pointerId: 1 });
  expect(onCommands).toHaveBeenCalledOnce();
});

/* Losing it saves, so a pause in the drag would be a second step for Undo. */
it('leaves the focus where it is when the plot is pressed', () => {
  open(adventure);
  expect(fireEvent.mouseDown(plot())).toBe(false);
});

/* The server's reset for counted things takes only resets, and refuses a length without its curve. */
it('puts the curve back with its length when things go back too', async () => {
  const globals = { 'rules.levels': 7, 'rules.fall': [48, 38, 28, 20, 14, 14, 14] };
  const doc = { schemaVersion: 1, globals, entities: {} } as never;
  const shipped = { schemaVersion: 1, globals: {}, entities: {} } as never;
  const { changed } = panelChanges({ controls: puzzle, doc, shipped, selectedIds: [] });
  const resetInstances = vi.fn();
  const structural = { controlId: 'x.count', prefab: 'x', entityIds: ['e'] } as never;
  const changes = changed.map((change) => ({ ...change, structural }));
  await revertPanel({ doc, resetInstances } as unknown as EditorSessionState, changes, undefined, puzzle);
  expect(resetInstances.mock.lastCall![0].resets).toEqual(
    ['rules.levels', 'rules.fall'].map((control) => ({ op: 'reset', control, targets: 'global' })),
  );
});

/* A curve is saved whole. On a slow connection the second point must not take back the first. */
it('keeps a point that still waits for the server when the next one is dragged', () => {
  const sent: unknown[] = [];
  const editor = open(
    adventure,
    {},
    {
      onCommands: (make: (doc: DesignDoc) => EditorCommand[]) => sent.push(make(editor.sessionStore.getState().doc)),
    },
  );
  act(() => editor.sessionStore.setState({ saved: 'saving' }));
  editor.update();
  move('Foes, Door 1', 3);
  fireEvent.click(screen.getByRole('button', { name: 'Next Door' }));
  move('Foes, Door 2', 5);
  fireEvent.blur(slider('Foes, Door 2'));
  expect(sent).toEqual([[set('run.foes', [3, 4, 5, 6])], [set('run.foes', [3, 5, 5, 6])]]);
});
