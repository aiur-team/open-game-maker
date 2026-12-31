import { act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { HeldAnswer, HeldMove } from '@ogm/contracts/game';

import { cleanUp, crates, on, openTools, pointer, TRASH } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanUp();
  vi.useRealTimers();
});

const wait = (ms = 50) => act(() => vi.advanceTimersByTimeAsync(ms));
const isRed = () => document.querySelector('.selring[data-refused]') !== null;
/** A game that draws what is held, and has no floor in the lower half of the picture. */
function drawingGame() {
  const holdThing = vi.fn(async ({ y }: HeldMove): Promise<HeldAnswer> => {
    const ok = y < 0.5;
    return { drawn: ok, ok, position: ok ? [1, 0, 1] : null };
  });
  return { holdThing, releaseThing: vi.fn() };
}
/** Takes the arena's one thing a little to the right. */
async function carry(holds?: ReturnType<typeof drawingGame>) {
  const editor = await openTools({ placed: { one: [0.25, 0.25] }, holds });
  const hand = pointer(editor.surface(), 'mouse');
  hand.down(...on(0.25, 0.25));
  hand.move(...on(0.5, 0.25));
  await wait();
  return { editor, hand };
}

it('shows a carried thing in the game where it would land, and lets it go on the drop', async () => {
  const holds = drawingGame();
  const { editor, hand } = await carry(holds);
  const [thing] = holds.holdThing.mock.calls.at(-1)!;
  expect(thing).toMatchObject({ id: 'one', prefab: 'brute', x: 0.5, y: 0.25 });
  expect(isRed()).toBe(false);
  expect(editor.positions().one).toEqual([2.5, 0, 5]);
  hand.up(...on(0.5, 0.25));
  await wait();
  expect(editor.positions().one).toEqual([5, 0, 5]);
  expect(holds.releaseThing).toHaveBeenCalledExactlyOnceWith(thing.hold, 'dropped');
  holds.holdThing.mockClear();
  await wait(2_000);
  expect(holds.holdThing).not.toHaveBeenCalled();
});

it('says a resting thing again, or the game takes it away', async () => {
  const holds = drawingGame();
  await carry(holds);
  holds.holdThing.mockClear();
  await wait(2_000);
  expect(holds.holdThing.mock.calls.length).toBeGreaterThan(1);
  expect(holds.holdThing.mock.calls.length).toBeLessThan(6);
});

it.each([
  ['draws held things', true],
  ['does not', false],
])('has a red ring where the game takes nothing, and stays where it was, in a game that %s', async (_which, draws) => {
  const holds = draws ? drawingGame() : undefined;
  const { editor, hand } = await carry(holds);
  if (!draws) expect(editor.game.project).toHaveBeenCalled();
  editor.game.project.mockResolvedValue(null);
  hand.move(...on(0.5, 0.75));
  await wait();
  expect(isRed()).toBe(true);
  hand.up(...on(0.5, 0.75));
  await wait();
  expect(isRed()).toBe(false);
  expect(editor.positions().one).toEqual([2.5, 0, 5]);
  if (holds) expect(holds.releaseThing).toHaveBeenLastCalledWith(expect.any(Number), 'cancelled');
});

it('is not red beside its own place, where the thing itself is in the way', async () => {
  const { editor, hand } = await carry();
  editor.game.project.mockResolvedValue(null);
  hand.move(...on(0.27, 0.25));
  await wait();
  expect(isRed()).toBe(false);
});

it.each(['Escape', 'a second finger', 'Trash', 'Play'])('leaves no picture in the game after %s', async (way) => {
  const holds = drawingGame();
  const { editor, hand } = await carry(holds);
  if (way === 'Escape') fireEvent.keyDown(window, { key: 'Escape' });
  if (way === 'a second finger') pointer(editor.surface(), 'touch', 2).down(300, 300);
  if (way === 'Trash') hand.move(TRASH.x, TRASH.y);
  if (way === 'Play') editor.play(true);
  await wait();
  expect(holds.releaseThing).toHaveBeenCalledExactlyOnceWith(expect.any(Number), 'cancelled');
  expect(isRed()).toBe(false);
});

it('marks a thing of the level red where it cannot stand, and puts it back when it is let go there', async () => {
  const manifest = { gizmos: { crate: ['translate'] } } as never;
  const editor = await openTools({ at: 'stage', doc: crates({ one: [0.25, 0.25] }), manifest });
  act(() => editor.session().setSelection(['one']));
  const hand = pointer(editor.surface(), 'mouse');
  hand.down(...on(0.25, 0.25));
  hand.move(...on(0.5, 0.25));
  await wait(100);
  expect(isRed()).toBe(false);
  editor.game.project.mockResolvedValue(null);
  hand.move(...on(0.5, 0.75));
  await wait(100);
  expect(isRed()).toBe(true);
  hand.up(...on(0.5, 0.75));
  await wait(100);
  expect(isRed()).toBe(false);
  expect(editor.game.applyDesign).toHaveBeenLastCalledWith(1, editor.session().doc, [], expect.any(Function));
  expect(editor.posted).not.toHaveBeenCalled();
});

it('marks a thing of the level red where the running game refuses the move', async () => {
  const manifest = { gizmos: { crate: ['translate'] } } as never;
  const editor = await openTools({ at: 'stage', doc: crates({ one: [0.25, 0.25] }), manifest });
  act(() => editor.session().setSelection(['one']));
  editor.game.applyDesign.mockImplementation((_rev, doc, _patches, refused) => refused?.('There is no room', doc));
  const hand = pointer(editor.surface(), 'mouse');
  hand.down(...on(0.25, 0.25));
  hand.move(...on(0.5, 0.25));
  await wait(100);
  expect(isRed()).toBe(true);
  hand.cancel();
  expect(isRed()).toBe(false);
});
