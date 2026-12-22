import { act, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { deleteEntityIntent } from '../transactions';
import { cleanUp, crates, openTools, settle, type OpenEditor } from './tools.testing';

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

it('goes back to the very chip it was made in, and keeps the arena open there', async () => {
  const editor = await openTools();
  await place(editor, 0.1, 0.1);
  await editor.press('Stage');
  await editor.press('Bosses');
  await act(async () => editor.game.closed());
  expect(editor.arena().active).toBe(false);
  /* Leaving a test chip closes the arena, also when Undo is what leaves it. */
  await editor.press('Undo');
  expect(screen.getByRole('button', { name: 'Arena', pressed: true })).toBeVisible();
  expect(editor.arena()).toMatchObject({ active: true, layout: [] });

  /* It is still at its test chip. */
  await editor.press('Stage');
  await act(async () => editor.game.closed());
  await place(editor, 0.2, 0.1);
  await editor.press('Props');
  await act(async () => editor.game.closed());
  await editor.press('Undo');
  expect(screen.getByRole('button', { name: 'Bosses', pressed: true })).toBeVisible();
  expect(editor.arena()).toMatchObject({ active: true, layout: [] });
});

it('does not hold up the design’s steps in a room, which has no arena', async () => {
  const editor = await openTools({ at: 'stage', doc: crates({ one: [0.25, 0.25] }) });
  act(() => void editor.session().submit(deleteEntityIntent(editor.session().doc, 'one', 'Removed')));
  await settle();
  await editor.press('Arena');
  await place(editor, 0.1, 0.1);
  await editor.joinRoom();
  await editor.press('Undo');
  expect(Object.keys(editor.session().doc.entities)).toEqual(['one']);
});

it('starts over with a new game', async () => {
  const editor = await openTools();
  await place(editor, 0.1, 0.1);
  await editor.restart();
  expect(positions(editor)).toEqual([]);
  expect(editor.button('Undo')).toBeDisabled();
});
