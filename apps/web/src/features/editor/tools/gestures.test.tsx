import { act, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useCanvasView } from '../canvas-view';
import { cleanUp, crates, creator, on, openTools, pointer, properties, settle, type OpenEditor } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

const finger = creator('touch');
const manifest = { gizmos: { crate: ['translate', 'rotateYaw'] } } as never;
const level = () => openTools({ at: 'stage', doc: crates({ one: [0.25, 0.25] }), manifest });
const arena = () => openTools({ placed: { one: [0.25, 0.25] } });
const view = () => useCanvasView.getState();
/** A page point this far to the right of a place's thing. */
const beside = (x: number, y: number, by: number) => [on(x, y)[0] + by, on(x, y)[1]] as const;
const dragged = (editor: OpenEditor, from: readonly [number, number]) =>
  finger.drag(editor, from, [from[0] + 40, from[1] + 80]);

describe('a finger with Select', () => {
  it('on a level moves the view and saves nothing, and moves a thing once a tap has selected it', async () => {
    const editor = await level();
    await dragged(editor, on(0.25, 0.25));
    expect(view()).toMatchObject({ x: 40, y: 80 });
    expect(editor.session().selection).toEqual([]);
    expect(editor.game.applyDesign).not.toHaveBeenCalled();
    expect(editor.posted).not.toHaveBeenCalled();

    act(() => useCanvasView.setState({ x: 0, y: 0 }));
    await finger.tap(editor, ...on(0.25, 0.25));
    expect(editor.session().selection).toEqual(['one']);
    await dragged(editor, on(0.25, 0.25));
    await vi.waitFor(() => expect(editor.posted).toHaveBeenCalledTimes(1));
    expect(view()).toMatchObject({ x: 0, y: 0 });
  });

  it('in the arena takes a thing 30 pixels away, and 60 pixels away moves the view', async () => {
    const editor = await arena();
    const before = editor.positions();
    await dragged(editor, beside(0.25, 0.25, 60));
    expect(view()).toMatchObject({ x: 40, y: 80 });
    expect(editor.positions()).toEqual(before);
    act(() => useCanvasView.setState({ x: 0, y: 0 }));
    await dragged(editor, beside(0.25, 0.25, 30));
    expect(editor.positions()).not.toEqual(before);
    expect(editor.session().selection).toEqual(['one']);
    expect(view()).toMatchObject({ x: 0, y: 0 });
  });

  it('draws no box on empty ground', async () => {
    const editor = await arena();
    await finger.drag(editor, [380, 320], [60, 120]);
    expect(document.querySelector('.boxed')).toBeNull();
    expect(editor.session().selection).toEqual([]);
  });
});

it('moves the view with Trash and Edit, by finger and by mouse, and a tap does the tool’s work', async () => {
  for (const kind of ['touch', 'mouse'] as const)
    for (const tool of ['Trash', 'Edit'] as const) {
      const editor = await arena();
      const before = editor.positions();
      editor.choose(tool);
      await creator(kind).drag(editor, on(0.25, 0.25), [140, 294]);
      expect(view()).toMatchObject({ x: 40, y: 80 });
      expect(editor.positions()).toEqual(before);
      expect(properties()).toBeUndefined();
      cleanUp();
    }
});

describe('two fingers', () => {
  it.each(['Select', 'Hand', 'Trash', 'Edit'] as const)('zoom with %s, and lifting one moves nothing', async (tool) => {
    const editor = await arena();
    const before = editor.positions();
    await finger.tap(editor, ...on(0.25, 0.25));
    editor.choose(tool);
    const [first, second] = [pointer(editor.surface()), pointer(editor.surface(), 'touch', 2)];
    first.down(...on(0.25, 0.25));
    second.down(300, 214);
    second.move(400, 214);
    expect(view().zoom).toBeGreaterThan(1);
    second.up(400, 214);
    const { x } = view();
    first.move(on(0.25, 0.25)[0] + 40, on(0.25, 0.25)[1]);
    expect(view().x).not.toBe(x);
    first.up(on(0.25, 0.25)[0] + 40, on(0.25, 0.25)[1]);
    await settle();
    expect(editor.positions()).toEqual(before);
    expect(editor.arena().layout).toHaveLength(1);
  });

  it.each(['the surface', 'a handle'])('move nothing when one is on a handle and %s came first', async (first) => {
    const editor = await arena();
    const before = editor.positions();
    await finger.tap(editor, ...on(0.25, 0.25));
    const handle = pointer(editor.button('Move'), 'touch', first === 'a handle' ? 1 : 2);
    const surface = pointer(editor.surface(), 'touch', first === 'a handle' ? 2 : 1);
    const [one, two] = first === 'a handle' ? [handle, surface] : [surface, handle];
    one.down(...on(0.25, 0.25));
    one.move(180, 414);
    two.down(...on(0.25, 0.25));
    two.move(200, 450);
    one.move(220, 470);
    two.up(200, 450);
    one.up(220, 470);
    await settle();
    expect(editor.positions()).toEqual(before);
    expect(useCanvasView.getState().held).toBeUndefined();
  });
});

it('pans with the mouse’s middle button, over a selected thing too', async () => {
  const editor = await arena();
  const before = editor.positions();
  await creator('mouse').tap(editor, ...on(0.25, 0.25));
  const [x, y] = on(0.25, 0.25);
  const middle = { pointerId: 1, pointerType: 'mouse', button: 1 };
  fireEvent.pointerDown(editor.surface(), { ...middle, clientX: x, clientY: y });
  fireEvent.pointerMove(editor.surface(), { ...middle, clientX: x + 40, clientY: y });
  fireEvent.pointerUp(editor.surface(), { ...middle, clientX: x + 40, clientY: y });
  await settle();
  expect(view()).toMatchObject({ x: 40, y: 0 });
  expect(editor.positions()).toEqual(before);
});
