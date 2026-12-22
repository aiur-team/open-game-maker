import { act, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { pointer } from '../place/place.testing';
import { cleanUp, crates, on, openTools, settle, TRASH, type OpenEditor } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

describe('in a level', () => {
  const manifest = { gizmos: { crate: ['translate', 'rotateYaw'] } } as never;
  const level = (props: Parameters<typeof openTools>[0] = {}) =>
    openTools({ at: 'stage', doc: crates({ one: [0.25, 0.25], two: [0.5, 0.25] }), manifest, ...props });
  const poses = (editor: OpenEditor) =>
    Object.fromEntries(Object.values(editor.session().doc.entities).map(({ id, props }) => [id, props.pose]));
  const saved = async (editor: OpenEditor, times: number) => {
    await vi.waitFor(() => expect(editor.posted).toHaveBeenCalledTimes(times));
    await settle();
  };

  it('shows a move in the game while it goes on, and saves it once', async () => {
    const editor = await level();
    const finger = pointer(editor.surface());
    act(() => editor.session().setSelection(['one', 'two']));
    finger.down(...on(0.25, 0.25));
    finger.move(140, 214);
    await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalled());
    /* From 2.5 by 1, on a grid of 1. */
    expect(document.querySelector<HTMLElement>('.ent')!.style.left).toBe('calc(40% - 45px)');
    expect(editor.posted).not.toHaveBeenCalled();
    finger.move(180, 414);
    finger.up(180, 414);
    await saved(editor, 1);
    /* The other keeps its distance. */
    expect(poses(editor)).toEqual({ one: { position: [5, 0, 10] }, two: { position: [7.5, 0, 10] } });
    await editor.press('Undo');
    await saved(editor, 2);
    expect(poses(editor)).toEqual({ one: { position: [2.5, 0, 5] }, two: { position: [5, 0, 5] } });
  });

  it('puts the game back when a move is given up', async () => {
    const editor = await level();
    const finger = pointer(editor.surface());
    finger.down(...on(0.25, 0.25));
    finger.move(180, 414);
    await vi.waitFor(() => expect(editor.game.applyDesign).toHaveBeenCalled());
    finger.cancel();
    expect(editor.game.applyDesign).toHaveBeenLastCalledWith(1, editor.session().doc, []);
    await settle();
    expect(editor.posted).not.toHaveBeenCalled();
  });

  it('deletes a selection as one transaction', async () => {
    const editor = await level();
    act(() => editor.session().setSelection(['one', 'two']));
    const finger = pointer(editor.surface());
    finger.down(...on(0.25, 0.25));
    finger.move(TRASH.x, TRASH.y);
    finger.up(TRASH.x, TRASH.y);
    await saved(editor, 1);
    expect(poses(editor)).toEqual({});
    expect(editor.session().selection).toEqual([]);
    await editor.press('Undo');
    await saved(editor, 2);
    expect(Object.keys(poses(editor))).toEqual(['two', 'one']);
  });

  it('deletes a tapped thing and turns one by keyboard', async () => {
    const editor = await level();
    act(() => editor.session().setSelection(['one']));
    const handle = editor.button('Rotate');
    fireEvent.click(handle, { detail: 0 });
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    fireEvent.click(handle, { detail: 0 });
    await saved(editor, 1);
    expect(poses(editor).one).toEqual({ position: [2.5, 0, 5], rotationY: 15 });
    editor.choose('Trash');
    const finger = pointer(editor.surface());
    finger.down(...on(0.5, 0.25));
    finger.up(...on(0.5, 0.25));
    await saved(editor, 2);
    expect(Object.keys(poses(editor))).toEqual(['one']);
  });
});
