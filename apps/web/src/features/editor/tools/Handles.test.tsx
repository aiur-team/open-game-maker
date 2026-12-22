import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { pointer } from '../place/place.testing';
import { cleanUp, creator, keys, KINDS, on, openTools, settle } from './tools.testing';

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
  orbit.getBoundingClientRect = () => new DOMRect(155, 369, 90, 90);
  const finger = pointer(editor.button('Rotate'));
  finger.down(260, 414);
  finger.move(200, 474);
  expect(orbit.style.rotate).toBe('90deg');
  finger.up(200, 474);
  await settle();
  /* A quarter turn clockwise seen from above, where the game counts the other way around. */
  expect(editor.arena().layout[0]!.rotationY).toBe(270);
  expect(orbit.style.rotate).toBe('');
  await editor.press('Undo');
  expect(editor.arena().layout[0]!.rotationY).toBeUndefined();
});
