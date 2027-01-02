import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { cleanUp, creator, keys, KINDS, on, openTools, pointer, settle } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

afterEach(cleanUp);

it.each(KINDS)('moves a thing by its handle by %s', async (kind) => {
  const editor = await openTools({ placed: { one: [0.25, 0.25] } });
  await creator(kind).tap(editor, ...on(0.25, 0.25));
  const handle = pointer(editor.button('Move'), kind);
  handle.down(50, 210);
  handle.move(150, 210);
  handle.up(150, 210);
  await settle();
  expect(editor.positions().one).toEqual([5, 0, 5]);
});

it('takes a handle, moves the thing and drops it', async () => {
  const editor = await openTools({ placed: { one: [0.25, 0.25] } });
  await keys(editor.surface(), 'Escape');
  act(() => editor.session().setSelection(['one']));
  const handle = editor.button('Move');
  fireEvent.click(handle, { detail: 0 });
  expect(handle).toHaveAttribute('aria-pressed', 'true');
  await keys(handle, 'ArrowRight', 'ArrowRight', 'ArrowDown');
  expect(editor.positions().one).toEqual([2.5, 0, 5]);
  fireEvent.click(handle, { detail: 0 });
  await settle();
  expect(editor.positions().one).toEqual([3.3, 0, 5.4]);
  fireEvent.click(handle, { detail: 0 });
  await keys(handle, 'ArrowRight', 'Escape');
  expect(editor.positions().one).toEqual([3.3, 0, 5.4]);
  expect(handle).toHaveAttribute('aria-pressed', 'false');
});

it('turns an arena thing with the finger, where the game says it can be turned', async () => {
  const plain = await openTools({ placed: { one: [0.5, 0.5] } });
  act(() => plain.session().setSelection(['one']));
  expect(screen.queryByRole('button', { name: 'Rotate' })).toBeNull();
  plain.unmount();

  const editor = await openTools({
    placed: { one: [0.5, 0.5] },
    manifest: { gizmos: { brute: ['rotateYaw'] } } as never,
  });
  act(() => editor.session().setSelection(['one']));
  const orbit = document.querySelector<HTMLElement>('.orbit')!;
  /* The handle is on the ring, a flat ellipse: from its front to its left end is a quarter of the way round. */
  orbit.getBoundingClientRect = () => new DOMRect(155, 369, 90, 30);
  const finger = pointer(editor.button('Rotate'));
  finger.down(200, 399);
  finger.move(155, 384);
  expect(orbit.style.getPropertyValue('--turn')).toBe('120deg');
  finger.up(155, 384);
  await settle();
  /* A quarter turn clockwise seen from above, where the game counts the other way around. */
  expect(editor.arena().layout[0]!.rotationY).toBe(270);
  expect(orbit.style.getPropertyValue('--turn')).toBe('');
  await editor.press('Undo');
  expect(editor.arena().layout[0]!.rotationY).toBeUndefined();
});

it.each([
  ['portrait', 'touch', 30],
  ['landscape', 'touch', 30],
  /* A tablet held sideways is as wide as a computer. */
  ['desktop', 'touch', 30],
  /* Around the ring, over its back: the other way. */
  ['desktop', 'mouse', 330],
] as const)('turns as the handle goes left from just over the middle of the ring (%s, %s)', async (size, kind, at) => {
  const editor = await openTools({
    size,
    placed: { one: [0.5, 0.5] },
    manifest: { gizmos: { brute: ['rotateYaw'] } } as never,
  });
  act(() => editor.session().setSelection(['one']));
  const orbit = document.querySelector<HTMLElement>('.orbit')!;
  orbit.getBoundingClientRect = () => new DOMRect(155, 369, 90, 30);
  const finger = pointer(editor.button('Rotate'), kind);
  finger.down(200, 374);
  for (let x = 199; x >= 185; x -= 1) finger.move(x, 374);
  const turn = Number.parseFloat(orbit.style.getPropertyValue('--turn')) - 30;
  if (kind === 'mouse') expect(turn).toBeLessThan(0);
  else expect(turn).toBeCloseTo(at);
  /* The running game shows it before it is let go; only then is there one step to undo. */
  const shown = editor.game.editorArena.mock.lastCall![0].layout[0]!.rotationY!;
  expect(shown).toBeCloseTo(360 - ((turn + 360) % 360), 0);
  expect(editor.arena().layout[0]!.rotationY).toBeUndefined();
  finger.up(185, 374);
  await settle();
  expect(editor.arena().layout[0]!.rotationY).toBe(shown);
});

it('leaves no step without a turn, and brings nothing back that went away in the meantime', async () => {
  const editor = await openTools({
    placed: { one: [0.5, 0.5] },
    manifest: { gizmos: { brute: ['rotateYaw'] } } as never,
  });
  act(() => editor.session().setSelection(['one']));
  const before = editor.arena().layout;
  const finger = pointer(editor.button('Rotate'));
  finger.down(200, 399);
  finger.move(200, 360);
  finger.up(200, 360);
  await settle();
  expect(editor.arena().layout).toBe(before);

  const handle = editor.button('Rotate');
  fireEvent.click(handle, { detail: 0 });
  await keys(handle, 'ArrowRight');
  await act(async () => editor.arena().remove('one'));
  await settle();
  expect(screen.queryByRole('button', { name: 'Rotate' })).toBeNull();
  expect(editor.game.editorArena.mock.lastCall![0].layout).toEqual([]);
});

it('tells a game that plays nothing of a turn that ends then', async () => {
  const editor = await openTools({
    placed: { one: [0.5, 0.5] },
    manifest: { gizmos: { brute: ['rotateYaw'] } } as never,
  });
  act(() => editor.session().setSelection(['one']));
  const handle = editor.button('Rotate');
  fireEvent.click(handle, { detail: 0 });
  await keys(handle, 'ArrowRight');
  await act(async () => editor.arena().play());
  editor.play(true);
  await settle();
  expect(editor.game.editorArena.mock.lastCall![0].phase).toBe('play');
});

/* A controller takes the same way: its A button clicks the focused handle (detail 0) and its D-pad sends arrows. */
it('turns by keys on the handle of the ring, and Escape takes the turn back', async () => {
  const editor = await openTools({
    placed: { one: [0.5, 0.5] },
    manifest: { gizmos: { brute: ['rotateYaw'] } } as never,
  });
  act(() => editor.session().setSelection(['one']));
  const handle = editor.button('Rotate');
  expect(handle.closest('.orbit')).not.toBeNull();
  fireEvent.click(handle, { detail: 0 });
  await keys(handle, 'ArrowRight', 'ArrowRight');
  fireEvent.click(handle, { detail: 0 });
  await settle();
  expect(editor.arena().layout[0]!.rotationY).toBe(330);
  fireEvent.click(handle, { detail: 0 });
  await keys(handle, 'ArrowRight', 'Escape');
  await settle();
  expect(editor.arena().layout[0]!.rotationY).toBe(330);
});
