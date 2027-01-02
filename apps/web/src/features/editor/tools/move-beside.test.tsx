import { act, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { usePlacedThings, type CanvasThings } from './placed-things';
import { cleanUp, crates, openTools, settle, type OpenEditor } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/notify/slice', async (original) => ({ ...(await original<object>()), pushToast: toast }));

afterEach(() => {
  cleanUp();
  toast.mockReset();
});

let things!: CanvasThings;
const Things = () => ((things = usePlacedThings()), null);
/** Two things a little apart, and a door far from them. */
const PLACES = { one: [0.2, 0.2], two: [0.3, 0.2], door: [0.7, 0.7] } as const;

async function open(at: 'arena' | 'stage') {
  const placed = at === 'arena' ? { placed: PLACES } : { doc: crates(PLACES) };
  const editor = await openTools({ at, size: 'desktop', properties: Things, ...placed });
  await act(async () => editor.session().setSelection(['one']));
  await settle();
  return editor;
}
const where = (editor: OpenEditor, at: string): Record<string, number[]> =>
  at === 'arena'
    ? editor.positions()
    : Object.fromEntries(
        Object.values(editor.session().doc.entities).map(({ id, props }) => [
          id,
          (props.pose as { position: number[] }).position,
        ]),
      );
const gap = (from: number[], to: number[]) => to.map((value, axis) => Math.round((value - from[axis]!) * 1000) / 1000);

it.each(['arena', 'stage'] as const)('moves two things beside a third in the %s, as one step (#4482)', async (at) => {
  const editor = await open(at);
  const before = where(editor, at);
  act(() => things.moveBeside(['one', 'two'], 'door'));
  await waitFor(() => expect(where(editor, at).one).not.toEqual(before.one));
  const after = where(editor, at);
  expect(Object.keys(after)).toEqual(Object.keys(before));
  expect(after.door).toEqual(before.door);
  // As far from each other as they were, and nearer to the door than where they came from.
  expect(gap(after.one!, after.two!)).toEqual(gap(before.one!, before.two!));
  expect(Math.hypot(...gap(after.one!, after.door!))).toBeLessThan(Math.hypot(...gap(before.one!, before.door!)) / 2);
  await settle();
  await editor.press('Undo');
  await waitFor(() => expect(where(editor, at)).toEqual(before));
});

it('leaves a thing where it is when the game takes it nowhere, and says so', async () => {
  const editor = await open('stage');
  const before = where(editor, 'stage');
  editor.game.validatePlacement.mockResolvedValue({ ok: false, reason: 'no room' } as never);
  act(() => things.moveBeside(['one'], 'door'));
  await waitFor(() => expect(toast).toHaveBeenCalledWith('There is no room for it here.'));
  expect(where(editor, 'stage')).toEqual(before);
});
