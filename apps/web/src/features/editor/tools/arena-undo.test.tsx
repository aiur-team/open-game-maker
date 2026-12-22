import { act, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { cleanUp, openTools, settle, type OpenEditor } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

const brute = { id: 'brute', label: 'Brute' };
/** Drops a card, as the catalogue does. */
const place = async (editor: OpenEditor, x: number, y: number) => {
  act(() => editor.arena().select(brute));
  await act(() => editor.arena().place({ x, y }));
  act(() => editor.arena().disarm());
  await settle();
};
const positions = (editor: OpenEditor) => Object.values(editor.positions());

it('takes one step for a drop, and shows the game what is left', async () => {
  const editor = await openTools();
  expect(editor.button('Undo')).toBeDisabled();
  await place(editor, 0.1, 0.1);
  await place(editor, 0.2, 0.1);
  await editor.press('Undo');
  expect(positions(editor)).toEqual([[1, 0, 2]]);
  expect(editor.game.editorArena).toHaveBeenLastCalledWith({ phase: 'edit', layout: editor.arena().layout });
  await editor.press('Undo');
  expect(positions(editor)).toEqual([]);
  expect(editor.button('Undo')).toBeDisabled();
  await editor.press('Redo');
  await editor.press('Redo');
  expect(positions(editor)).toEqual([
    [1, 0, 2],
    [2, 0, 2],
  ]);
  expect(editor.button('Redo')).toBeDisabled();
});

it('leaves no step for a drop the game refuses afterwards', async () => {
  const editor = await openTools();
  await place(editor, 0.1, 0.1);
  await editor.refuse();
  expect(positions(editor)).toEqual([]);
  expect(editor.button('Undo')).toBeDisabled();
  expect(editor.button('Redo')).toBeDisabled();

  await place(editor, 0.1, 0.1);
  await place(editor, 0.2, 0.1);
  await editor.refuse();
  await editor.press('Undo');
  expect(positions(editor)).toEqual([]);
  expect(editor.button('Undo')).toBeDisabled();
});

it('puts a step back in line when the game refuses its undo', async () => {
  const editor = await openTools();
  await place(editor, 0.1, 0.1);
  await editor.press('Undo');
  await editor.refuse();
  expect(positions(editor)).toEqual([[1, 0, 2]]);
  expect(editor.button('Redo')).toBeDisabled();
  await editor.press('Undo');
  expect(positions(editor)).toEqual([]);
});

it('goes back to the arena’s category to undo there', async () => {
  const editor = await openTools();
  await place(editor, 0.1, 0.1);
  await editor.press('Sound');
  await act(async () => editor.game.closed());
  expect(editor.arena().active).toBe(false);
  await editor.press('Undo');
  expect(screen.getByRole('button', { name: 'Arena', pressed: true })).toBeVisible();
  expect(editor.arena()).toMatchObject({ active: true, layout: [] });
});

it('starts over with a new game', async () => {
  const editor = await openTools();
  await place(editor, 0.1, 0.1);
  await editor.restart();
  expect(positions(editor)).toEqual([]);
  expect(editor.button('Undo')).toBeDisabled();
});
