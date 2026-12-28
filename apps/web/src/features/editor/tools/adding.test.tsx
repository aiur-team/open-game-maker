import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Properties from '../slots/properties';
import { cleanUp, crates, creator, keys, KINDS, on, openTools, rings, settle } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(() => {
  cleanUp();
  localStorage.clear();
});

const placed = { a: [0.2, 0.2], b: [0.6, 0.2], c: [0.4, 0.4] } as const;
const [A, B, NOWHERE] = [on(0.2, 0.2), on(0.6, 0.2), on(0.8, 0.8)];
const open = (props: Parameters<typeof openTools>[0] = {}) => openTools({ placed, properties: Properties, ...props });
const named = (name: string) => screen.queryByRole('button', { name });

describe.each(KINDS)('Select pressed twice, by %s', (kind) => {
  const hand = creator(kind);

  it('adds a thing with each tap, or takes it away, and one slip loses nothing', async () => {
    const editor = await open();
    editor.choose('Select');
    expect(named('Select several')).toHaveAttribute('aria-pressed', 'true');
    for (const at of [A, B, A]) await hand.tap(editor, ...at);
    expect(editor.session().selection).toEqual(['b']);
    await hand.tap(editor, ...A);
    await hand.tap(editor, ...NOWHERE);
    expect(editor.session().selection).toEqual(['b', 'a']);
    expect(rings()).toBe(2);
    expect(screen.getByText('2 things')).toBeInTheDocument();
  });
});

const mouse = creator('mouse');

it.each([
  ['a third press on Select', (editor: Awaited<ReturnType<typeof open>>) => editor.choose('Select')],
  ['another tool', (editor) => editor.choose('Hand')],
  ['Escape', () => void fireEvent.keyDown(document.body, { key: 'Escape' })],
])('ends with %s, and keeps what is selected', async (_how, end) => {
  const editor = await open();
  editor.choose('Select');
  await mouse.tap(editor, ...A);
  await mouse.tap(editor, ...B);
  end(editor);
  editor.choose('Hand');
  editor.choose('Select');
  expect(named('Select several')).toBeNull();
  expect(editor.session().selection).toEqual(['a', 'b']);
  await mouse.tap(editor, ...B);
  expect(editor.session().selection).toEqual(['b']);
});

it('ends with Play and with another category', async () => {
  const editor = await open();
  editor.choose('Select');
  editor.play(true);
  editor.play(false);
  expect(named('Select several')).toBeNull();
  editor.choose('Select');
  await editor.press('Stage');
  expect(named('Select several')).toBeNull();
});

it('says so where the tools are folded', async () => {
  const editor = await open();
  editor.choose('Select');
  await mouse.tap(editor, ...A);
  expect(named('Select several')).toBeInTheDocument();
  await editor.press('Collapse the tools');
  expect(named('Select several tool, show the tools')).toHaveClass('adding');
  expect(screen.getByText('1 thing')).toBeInTheDocument();
});

it.each([['shiftKey'], ['metaKey'], ['ctrlKey']])(
  'adds with %s and the mouse, by a click and by a box',
  async (held) => {
    const editor = await open({ size: 'desktop' });
    await mouse.tap(editor, ...A);
    const press = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', [clientX, clientY]: readonly number[]) =>
      fireEvent[type](editor.surface(), {
        ...{ pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse', clientX, clientY, [held]: true },
      });
    press('pointerDown', B);
    press('pointerUp', B);
    await settle();
    expect(editor.session().selection).toEqual(['a', 'b']);
    press('pointerDown', on(0.3, 0.35));
    press('pointerMove', on(0.5, 0.45));
    press('pointerUp', on(0.5, 0.45));
    await settle();
    expect(editor.session().selection).toEqual(['a', 'b', 'c']);
  },
);

it('moves all of them by one that is dragged', async () => {
  const editor = await open();
  editor.choose('Select');
  await mouse.tap(editor, ...A);
  await mouse.drag(editor, B, on(0.7, 0.3));
  expect(editor.positions()).toEqual({ a: [3, 0, 6], b: [7, 0, 6], c: [4, 0, 8] });
});

describe('what is done to several', () => {
  it('selects all of one kind, and deletes them as one step', async () => {
    const editor = await open({ size: 'desktop' });
    act(() => void editor.arena().edit((now) => [...now, { id: 'd', enemy: 'scout', position: [8, 0, 16] }]));
    editor.choose('Select');
    await mouse.tap(editor, ...A);
    await editor.press('All 3');
    expect(editor.session().selection).toEqual(['a', 'b', 'c']);
    expect(named('All 3')).toBeNull();
    await editor.press('Delete');
    expect(Object.keys(editor.positions())).toEqual(['d']);
    await editor.press('Undo');
    expect(Object.keys(editor.positions())).toHaveLength(4);
  });

  it('has no All for things of two kinds', async () => {
    const editor = await open({ size: 'desktop' });
    act(() => void editor.arena().edit((now) => [...now, { id: 'd', enemy: 'scout', position: [8, 0, 16] }]));
    await act(async () => editor.session().setSelection(['a', 'd']));
    expect(screen.getByText('2 things')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^All / })).toBeNull();
  });

  it('locks and copies them, and Ctrl+A selects everything', async () => {
    const editor = await open({ size: 'desktop' });
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    await settle();
    expect(editor.session().selection).toEqual(['a', 'b', 'c']);
    await editor.press('Copy');
    await settle();
    expect(editor.arena().layout).toHaveLength(6);
    await editor.press('Lock');
    expect(
      editor.arena().layout.filter((entry) => (entry as { thing?: { locked?: boolean } }).thing?.locked),
    ).toHaveLength(3);
    expect(named('Delete')).toBeDisabled();
    await editor.press('Unlock');
    expect(named('Delete')).toBeEnabled();
  });

  it('works in a level, and with the keyboard’s cursor', async () => {
    const editor = await open({
      at: 'stage',
      placed: {},
      doc: crates({ x: [0.5, 0.5], y: [0.2, 0.2], z: [0.8, 0.2] }),
    });
    editor.choose('Select');
    await mouse.tap(editor, ...A);
    await keys(editor.surface(), 'Enter');
    expect(editor.session().selection).toEqual(['y', 'x']);
    await editor.press('All 3');
    await editor.press('Delete');
    expect(editor.session().doc.entities).toEqual({});
    expect(editor.posted).toHaveBeenCalledOnce();
  });
});
