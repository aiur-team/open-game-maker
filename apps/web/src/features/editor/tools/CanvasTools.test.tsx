import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useCanvasView } from '../canvas-view';
import {
  cleanUp,
  creator,
  keys,
  KINDS,
  on,
  openTools,
  pointer,
  properties,
  rings,
  settle,
  TRASH,
  crates,
} from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

/** Of the picture's height, and pixels. */
const boxTop = () =>
  document
    .querySelector<HTMLElement>('.ent')!
    .style.top.match(/^calc\(([\d.]+) \* var\(--edit-game-height, 100%\) \+ (-?[\d.]+)px\)$/u)!
    .slice(1)
    .map((part) => Math.round(Number(part) * 100) / 100);

describe.each(KINDS)('Select by %s', (kind) => {
  const { hand, tap, drag } = creator(kind);

  it('is the tool a creator starts with, and a tap selects a thing or nothing', async () => {
    const editor = await openTools({ placed: { near: [0.25, 0.25], far: [0.75, 0.25] } });
    expect(editor.button('Select')).toHaveAttribute('aria-pressed', 'true');
    await tap(editor, ...on(0.25, 0.25));
    expect(editor.session().selection).toEqual(['near']);
    expect(editor.game.select).toHaveBeenLastCalledWith(['near']);
    expect(rings()).toBe(1);
    await tap(editor, ...on(0.75, 0.25));
    expect(editor.session().selection).toEqual(['far']);
    await tap(editor, ...on(0.5, 0.75));
    expect(editor.session().selection).toEqual([]);
    expect(rings()).toBe(0);
    expect(editor.arena().layout).toHaveLength(2);
  });

  it('goes by what the game says is under the finger', async () => {
    const editor = await openTools({ placed: { front: [0.25, 0.25], behind: [0.3, 0.25] } });
    editor.game.pickAt.mockResolvedValue([
      { id: 'the floor', kind: 'entity' },
      { id: 'behind', kind: 'entity' },
    ]);
    await tap(editor, 100, 244);
    expect(editor.game.pickAt).toHaveBeenLastCalledWith(0.25, 0.25);
    expect(editor.session().selection).toEqual(['behind']);
  });

  it('moves a thing with what else is selected, as one step for Undo', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25], two: [0.5, 0.25], three: [0.75, 0.75] } });
    const before = editor.positions();
    act(() => editor.session().setSelection(['one', 'two']));
    await drag(editor, on(0.25, 0.25), [140, 300], on(0.35, 0.5));
    expect(editor.positions()).toEqual({ one: [3.5, 0, 10], two: [6, 0, 10], three: before.three });
    const after = editor.positions();
    await editor.press('Undo');
    expect(editor.positions()).toEqual(before);
    expect(editor.button('Undo')).toBeDisabled();
    await editor.press('Redo');
    expect(editor.positions()).toEqual(after);
  });

  it('moves a thing that was not selected by itself, with its ring under the finger all along', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25], two: [0.5, 0.25] } });
    await tap(editor, ...on(0.5, 0.25));
    hand(editor).down(...on(0.25, 0.25));
    hand(editor).move(100, 414);
    expect(editor.session().selection).toEqual(['one']);
    expect(boxTop()).toEqual([0.25, 125.3]);
    expect(editor.positions().one).toEqual([2.5, 0, 5]);
    hand(editor).up(100, 414);
    await settle();
    expect(editor.positions()).toEqual({ one: [2.5, 0, 10], two: [5, 0, 5] });
    expect(boxTop()).toEqual([0.5, -74.7]);
  });

  it('leaves a thing where it was when the game has no spot there, and beside the picture', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25] } });
    const before = editor.positions();
    editor.game.project.mockResolvedValueOnce(null);
    await drag(editor, on(0.25, 0.25), [200, 500]);
    expect(editor.positions()).toEqual(before);
    await drag(editor, on(0.25, 0.25), [-20, 200]);
    expect(editor.positions()).toEqual(before);
    expect(editor.button('Undo')).toBeDisabled();
    expect(useCanvasView.getState().held).toBeUndefined();
  });

  it('drops everything in hand on Escape', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25] } });
    hand(editor).down(...on(0.25, 0.25));
    hand(editor).move(200, 500);
    fireEvent.keyDown(window, { key: 'Escape' });
    hand(editor).up(200, 500);
    await settle();
    expect(editor.positions().one).toEqual([2.5, 0, 5]);
    expect(useCanvasView.getState().held).toBeUndefined();
  });
});

it('selects everything in a box that the mouse drags on empty ground', async () => {
  const editor = await openTools({ placed: { one: [0.25, 0.25], two: [0.5, 0.25], three: [0.25, 0.75] } });
  const mouse = creator('mouse').hand(editor);
  mouse.down(380, 320);
  mouse.move(60, 120);
  expect(document.querySelector('.boxed')).toHaveStyle({ left: '60px', top: '76px', width: '320px', height: '200px' });
  mouse.up(60, 120);
  expect(document.querySelector('.boxed')).toBeNull();
  expect(editor.session().selection).toEqual(['one', 'two']);
  expect(rings()).toBe(2);
});

describe.each(KINDS)('Trash by %s', (kind) => {
  const { hand, tap } = creator(kind);

  it('deletes what is tapped, and Undo restores it', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25], two: [0.75, 0.25] } });
    const before = editor.positions();
    editor.choose('Trash');
    await tap(editor, ...on(0.5, 0.75));
    expect(editor.positions()).toEqual(before);
    await tap(editor, ...on(0.25, 0.25));
    expect(editor.positions()).toEqual({ two: before.two });
    await editor.press('Undo');
    expect(editor.positions()).toEqual(before);
  });

  it('deletes a selection that is dragged onto it, as one step', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25], two: [0.5, 0.25], three: [0.25, 0.75] } });
    const before = editor.positions();
    act(() => editor.session().setSelection(['one', 'two']));
    hand(editor).down(...on(0.25, 0.25));
    hand(editor).move(60, 180);
    expect(editor.button('Trash')).toHaveAttribute('aria-pressed', 'false');
    hand(editor).move(TRASH.x, TRASH.y);
    expect(editor.button('Trash')).toHaveAttribute('aria-pressed', 'true');
    hand(editor).up(TRASH.x, TRASH.y);
    await settle();
    expect(editor.positions()).toEqual({ three: before.three });
    expect(editor.button('Trash')).toHaveAttribute('aria-pressed', 'false');
    expect(editor.button('Select')).toHaveAttribute('aria-pressed', 'true');
    await editor.press('Undo');
    expect(editor.positions()).toEqual(before);
    expect(editor.button('Undo')).toBeDisabled();
  });
});

describe.each(KINDS)('Edit by %s', (kind) => {
  const { tap } = creator(kind);

  it('opens the properties of what is tapped, and closes them with it', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25] } });
    await tap(editor, ...on(0.25, 0.25));
    expect(properties()).toBeUndefined();
    await tap(editor, ...on(0.5, 0.75));
    editor.choose('Edit');
    await tap(editor, ...on(0.25, 0.25));
    expect(properties()).toBe('Brute here');
    expect(rings()).toBe(1);
    expect(screen.getByRole('button', { name: 'Move' })).toBeVisible();
    await tap(editor, ...on(0.5, 0.75));
    expect(properties()).toBeUndefined();
  });

  it('opens the one selected thing at once', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25] } });
    await tap(editor, ...on(0.25, 0.25));
    editor.choose('Edit');
    expect(properties()).toBe('Brute here');
  });
});

it('goes back to the thing with its ring when the game refuses a move', async () => {
  const editor = await openTools({ placed: { one: [0.25, 0.25] } });
  editor.game.throwOnNext();
  await creator('touch').drag(editor, on(0.25, 0.25), on(0.25, 0.5));
  expect(boxTop()).toEqual([0.5, -74.7]);
  await editor.refuse();
  expect(editor.positions().one).toEqual([2.5, 0, 5]);
  expect(boxTop()).toEqual([0.25, -74.7]);
});

it('shows the properties of whatever is selected on desktop', async () => {
  const editor = await openTools({ size: 'desktop', placed: { one: [0.25, 0.25], two: [0.75, 0.25] } });
  expect(properties()).toBeUndefined();
  act(() => editor.session().setSelection(['one']));
  expect(properties()).toBe('Brute here');
  act(() => editor.session().setSelection(['one', 'two']));
  expect(properties()).toBe('2 things here');
  act(() => editor.session().setSelection(['two']));
  await editor.press('Close properties');
  expect(properties()).toBeUndefined();
  await editor.press('Edit');
  expect(properties()).toBe('Brute here');
  act(() => editor.arena().remove('two'));
  expect(properties()).toBeUndefined();
});

it('selects, deletes and opens what the arrows and Enter point at', async () => {
  const editor = await openTools({ placed: { one: [0.5, 0.5] } });
  await keys(editor.surface(), 'Enter');
  expect(editor.session().selection).toEqual(['one']);
  editor.choose('Edit');
  expect(properties()).toBe('Brute here');
  editor.choose('Trash');
  await keys(editor.surface(), 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
  expect(editor.arena().layout).toHaveLength(1);
  await keys(editor.surface(), 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Enter');
  expect(editor.arena().layout).toHaveLength(0);
});

it('lets an arrow out at the edge', async () => {
  const editor = await openTools();
  const left = () => fireEvent.keyDown(editor.surface(), { key: 'ArrowLeft' });
  for (let step = 0; step < 10; step += 1) expect(left()).toBe(false);
  expect(left()).toBe(true);
});

it('places a test’s card with a tap, which is one step for Undo', async () => {
  const editor = await openTools();
  await editor.press('Foes');
  act(() => editor.arena().select({ id: 'chief', label: 'Chief' }));
  const finger = pointer(editor.surface());
  finger.down(200, 444);
  finger.up(200, 444);
  await settle();
  expect(editor.arena().layout).toEqual([expect.objectContaining({ enemy: 'chief', position: [5, 0, 10] })]);
  await editor.press('Undo');
  expect(editor.arena().layout).toEqual([]);
});

/* Somebody else has the edit lease. */
it.each([
  ['an arena', { placed: { one: [0.25, 0.25] } }],
  ['a level', { at: 'stage', doc: crates({ one: [0.25, 0.25] }), manifest: { gizmos: { crate: ['translate'] } } }],
] as const)('moves and removes nothing in %s for someone who can only look', async (_, props) => {
  const { drag, tap } = creator('mouse');
  const editor = await openTools(props as never);
  await act(() => editor.session().loseLease('creator'));
  const before = { doc: editor.session().doc, layout: editor.arena().layout };
  editor.game.applyDesign.mockClear();
  await drag(editor, on(0.25, 0.25), on(0.25, 0.5));
  editor.choose('Trash');
  await tap(editor, ...on(0.25, 0.25));
  expect({ doc: editor.session().doc, layout: editor.arena().layout }).toEqual(before);
  expect(editor.game.applyDesign).not.toHaveBeenCalled();
  expect(editor.posted).not.toHaveBeenCalled();
});
