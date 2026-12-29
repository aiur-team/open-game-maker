import { act, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { withThing } from '@ogm/contracts/browser';

import { saveSnapPrefs } from '../SnapPrefs';
import { cleanUp, crates, creator, on, openTools, settle, type OpenEditor } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(() => {
  cleanUp();
  localStorage.clear();
  delete document.documentElement.dataset.focusInput;
});

const mouse = creator('mouse');
const key = (name: string, more: KeyboardEventInit = {}, target: Element = document.body) =>
  fireEvent.keyDown(target, { key: name, ...more });
/** The arrows have stopped, and what they did is saved. */
const stopped = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));
const saveSnap = (grid: number) => saveSnapPrefs('game', { version: 1, enabled: true, grid });
const where = (editor: OpenEditor, id: string) => {
  const entity = editor.session().doc.entities[id];
  return entity && (entity.props.pose as { position: number[] }).position;
};

/** The arena with two things, the first of them selected. */
const open = async (grid?: number) => {
  if (grid) saveSnap(grid);
  const editor = await openTools({ placed: { one: [0.2, 0.2], two: [0.6, 0.2] } });
  await mouse.tap(editor, ...on(0.2, 0.2));
  return editor;
};

describe('arrows in the arena', () => {
  it('moves by the grid, shows each step, and takes back three quick ones at once', async () => {
    const editor = await open(0.5);
    editor.game.editorArena.mockClear();
    for (let press = 0; press < 3; press++) key('ArrowRight');
    const shown = editor.game.editorArena.mock.calls.map(([{ layout }]) => layout[0]!.position[0]);
    expect(shown).toEqual([2.5, 3, 3.5]);
    await stopped();
    expect(editor.positions()).toEqual({ one: [3.5, 0, 4], two: [6, 0, 4] });
    await editor.press('Undo');
    expect(editor.positions().one).toEqual([2, 0, 4]);
    expect(editor.button('Undo')).toBeDisabled();
  });

  it('goes five steps with Shift, and down is to the front', async () => {
    const editor = await open(0.5);
    key('ArrowDown', { shiftKey: true });
    await stopped();
    expect(editor.positions().one).toEqual([2, 0, 6.5]);
  });

  it('moves all that are selected, but not a locked one', async () => {
    const editor = await open(1);
    act(() => editor.session().setSelection(['one', 'two']));
    act(
      () =>
        void editor
          .arena()
          .edit((now) => now.map((entry) => (entry.id === 'two' ? withThing(entry, { locked: true }) : entry))),
    );
    key('ArrowLeft');
    await stopped();
    expect(editor.positions()).toEqual({ one: [1, 0, 4], two: [6, 0, 4] });
  });

  it('takes the step back that is not saved yet', async () => {
    const editor = await open(1);
    key('ArrowRight');
    key('z', { metaKey: true });
    await stopped();
    expect(editor.positions().one).toEqual([2, 0, 4]);
    expect(editor.game.editorArena.mock.lastCall![0].layout[0]!.position).toEqual([2, 0, 4]);
    expect(editor.button('Redo')).toBeDisabled();
  });
});

describe('the other keys', () => {
  it('deletes, copies, undoes and redoes', async () => {
    const editor = await open();
    key('d', { ctrlKey: true });
    await waitFor(() => expect(editor.arena().layout).toHaveLength(3));
    key('Delete');
    await settle();
    expect(Object.keys(editor.positions())).toEqual(['one', 'two']);
    key('z', { ctrlKey: true });
    await settle();
    expect(editor.arena().layout).toHaveLength(3);
    key('Z', { ctrlKey: true, shiftKey: true });
    await settle();
    expect(editor.arena().layout).toHaveLength(2);
  });

  it('leaves the keys to who types, and to an open dialog', async () => {
    const editor = await open();
    const message = document.createElement('textarea');
    document.body.append(message);
    for (const name of ['Backspace', 'ArrowRight']) expect(key(name, {}, message)).toBe(true);
    expect(key('z', { ctrlKey: true }, message)).toBe(true);
    message.remove();
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.getClientRects = () => [new DOMRect(0, 0, 9, 9)] as unknown as DOMRectList;
    document.body.append(dialog);
    expect(key('Delete')).toBe(true);
    dialog.remove();
    await stopped();
    expect(editor.positions()).toEqual({ one: [2, 0, 4], two: [6, 0, 4] });
  });

  it('undoes from a slider, which has no Undo of its own', async () => {
    const editor = await open();
    key('Delete');
    await settle();
    const slider = document.createElement('input');
    slider.type = 'range';
    document.body.append(slider);
    key('z', { ctrlKey: true }, slider);
    await settle();
    expect(editor.arena().layout).toHaveLength(2);
  });

  it('moves the keyboard’s cursor while that shows, and leaves the arrows to a button and a controller', async () => {
    const editor = await open();
    document.documentElement.dataset.focusInput = 'keyboard';
    act(() => editor.surface().focus());
    const cursor = () => document.querySelector<HTMLElement>('.ev-canvas > .cursor')?.style.left;
    const before = cursor();
    expect(before).toBeDefined();
    key('ArrowRight', {}, editor.surface());
    expect(cursor()).not.toBe(before);
    act(() => editor.surface().blur());
    key('ArrowRight', {}, editor.button('Hand'));
    document.documentElement.dataset.focusInput = 'gamepad';
    key('ArrowRight');
    await stopped();
    expect(editor.positions().one).toEqual([2, 0, 4]);
  });
});

describe('in a level', () => {
  it('moves, and saves three quick arrows as one step', async () => {
    saveSnap(0.5);
    const editor = await openTools({ at: 'stage', doc: crates({ one: [0.2, 0.2], two: [0.6, 0.2] }) });
    await mouse.tap(editor, ...on(0.2, 0.2));
    for (let press = 0; press < 3; press++) key('ArrowRight');
    await stopped();
    expect(where(editor, 'one')).toEqual([3.5, 0, 4]);
    expect(where(editor, 'two')).toEqual([6, 0, 4]);
    expect(editor.posted).toHaveBeenCalledOnce();
    key('z', { ctrlKey: true });
    await settle();
    expect(where(editor, 'one')).toEqual([2, 0, 4]);
    key('Backspace');
    await settle();
    expect(Object.keys(editor.session().doc.entities)).toEqual(['two']);
  });
});
