import { act, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useCanvasView } from '../canvas-view';
import { cleanUp, creator, keys, KINDS, on, openTools, pointer, settle } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

describe.each(KINDS)('Hand by %s', (kind) => {
  const { tap, drag } = creator(kind);

  it('moves the picture and nothing on it', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25] } });
    editor.choose('Hand');
    await tap(editor, ...on(0.25, 0.25));
    expect(editor.session().selection).toEqual([]);
    await drag(editor, on(0.25, 0.25), [160, 144], [180, 114]);
    expect(editor.picture.style.transform).toBe('translate(80px, -100px) scale(1)');
    expect(editor.positions().one).toEqual([2.5, 0, 5]);
    expect(editor.game.project).not.toHaveBeenCalled();
    expect(editor.game.pickAt).not.toHaveBeenCalled();
    expect(editor.button('Undo')).toBeDisabled();
    /* Select then finds the thing where it is now. */
    editor.choose('Select');
    await tap(editor, 180, 114);
    expect(editor.session().selection).toEqual(['one']);
  });

  it('is Hand for as long as Space is held', async () => {
    const editor = await openTools({ size: 'desktop' });
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(editor.button('Hand')).toHaveAttribute('aria-pressed', 'true');
    await drag(editor, [200, 300], [260, 300]);
    expect(editor.picture.style.transform).toBe('translate(60px, 0px) scale(1)');
    fireEvent.keyUp(document.body, { key: ' ' });
    expect(editor.button('Select')).toHaveAttribute('aria-pressed', 'true');
  });
});

it('brings any part of the picture to the middle with Hand, and no further', async () => {
  const editor = await openTools();
  editor.choose('Hand');
  const finger = pointer(editor.surface());
  finger.down(200, 444);
  finger.move(2000, 444);
  expect(useCanvasView.getState()).toMatchObject({ x: 200, y: 0 });
  finger.move(200, -2000);
  expect(useCanvasView.getState()).toMatchObject({ x: 0, y: -400 });
  /* Let go near where it was, it is back there. */
  finger.move(210, 440);
  finger.up(210, 440);
  expect(useCanvasView.getState()).toMatchObject({ x: 0, y: 0 });
});

describe('two fingers', () => {
  it('zoom the picture with Hand, about where they are, and bring it home when it is small again', async () => {
    const editor = await openTools();
    editor.choose('Hand');
    const [first, second] = [pointer(editor.surface()), pointer(editor.surface(), 'touch', 2)];
    first.down(150, 444);
    second.down(250, 444);
    first.move(100, 444);
    second.move(300, 444);
    expect(useCanvasView.getState()).toMatchObject({ zoom: 2, x: -200, y: -400 });
    second.move(1200, 444);
    expect(useCanvasView.getState().zoom).toBe(4);
    second.move(160, 444);
    second.up(160, 444);
    expect(useCanvasView.getState()).toMatchObject({ zoom: 1, x: 0, y: 0 });
    /* The finger that stays goes on panning. */
    first.move(160, 444);
    expect(useCanvasView.getState()).toMatchObject({ zoom: 1, x: 60, y: 0 });
  });

  it('take back what one finger began with another tool', async () => {
    const editor = await openTools({ placed: { one: [0.25, 0.25] } });
    const [first, second] = [pointer(editor.surface()), pointer(editor.surface(), 'touch', 2)];
    first.down(...on(0.25, 0.25));
    first.move(200, 500);
    second.down(300, 600);
    first.move(220, 520);
    second.up(300, 600);
    first.up(220, 520);
    await settle();
    expect(editor.positions().one).toEqual([2.5, 0, 5]);
    expect(useCanvasView.getState()).toMatchObject({ zoom: 1, held: undefined });
  });
});

it('zooms with the wheel about the mouse, with every tool', async () => {
  const editor = await openTools({ size: 'desktop' });
  const wheel = () => fireEvent.wheel(editor.surface(), { clientX: 100, clientY: 44, deltaY: -400 * Math.log(2) });
  for (const tool of ['Select', 'Trash', 'Edit', 'Hand'] as const) {
    useCanvasView.setState({ x: 0, y: 0, zoom: 1 });
    editor.choose(tool);
    wheel();
    expect(useCanvasView.getState().zoom).toBeCloseTo(2);
  }
  expect(useCanvasView.getState().zoom).toBeCloseTo(2);
  expect(useCanvasView.getState().x).toBeCloseTo(-100);
  editor.play(true);
  expect(editor.picture.style.transform).toBe('');
});

it('moves the picture with Hand', async () => {
  const editor = await openTools();
  editor.choose('Hand');
  await keys(editor.surface(), 'ArrowLeft', 'ArrowDown');
  expect(useCanvasView.getState()).toMatchObject({ x: 40, y: -80, zoom: 1 });
  await keys(editor.surface(), '+');
  expect(useCanvasView.getState().zoom).toBe(1.25);
  await keys(editor.surface(), '-');
  expect(useCanvasView.getState()).toMatchObject({ x: 0, y: 0, zoom: 1 });
});

it('leaves Space to a field and to a button the creator came to by keyboard', async () => {
  const editor = await openTools({ size: 'desktop' });
  const field = document.body.appendChild(document.createElement('input'));
  expect(fireEvent.keyDown(field, { key: ' ' })).toBe(true);
  fireEvent.keyDown(document.body, { key: 'Tab' });
  expect(fireEvent.keyDown(editor.button('Trash'), { key: ' ' })).toBe(true);
  expect(editor.button('Select')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.pointerDown(editor.button('Trash'));
  expect(fireEvent.keyDown(editor.button('Trash'), { key: ' ' })).toBe(false);
  expect(editor.button('Hand')).toHaveAttribute('aria-pressed', 'true');
  act(() => void window.dispatchEvent(new Event('blur')));
  expect(editor.button('Select')).toHaveAttribute('aria-pressed', 'true');
});

it('leaves Space to the chat’s message box, which is a field in a shadow root', async () => {
  const editor = await openTools({ size: 'desktop' });
  const box = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
  expect(fireEvent.keyDown(box.appendChild(document.createElement('textarea')), { key: ' ' })).toBe(true);
  expect(editor.button('Select')).toHaveAttribute('aria-pressed', 'true');
});

it('leaves Space to an open dialog, and the page also holds closed ones', async () => {
  const editor = await openTools({ size: 'desktop' });
  const dialog = document.body.appendChild(document.createElement('section'));
  dialog.setAttribute('aria-modal', 'true');
  expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(false);
  fireEvent.keyUp(document.body, { key: ' ' });
  dialog.getClientRects = () => [new DOMRect(0, 0, 9, 9)] as unknown as DOMRectList;
  expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(true);
  expect(editor.button('Select')).toHaveAttribute('aria-pressed', 'true');
});
