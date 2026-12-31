import { act } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorRing } from '@ogm/contracts/game';

import type { GameFrameController } from '../frame';
import { cleanUp, on, openTools, pointer, rings } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

/* The page has no style sheet here: e2e/editor-rings.spec.ts looks at the sizes and colors. */
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanUp();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const wait = (ms = 50) => act(() => vi.advanceTimersByTimeAsync(ms));

/** A game that answers for its rings when it is told to. */
function ringGame({ names = ['rings', 'track'] } = {}) {
  const answers: { yes(): Promise<void>; no(): Promise<void>; never(): Promise<void> }[] = [];
  const drawRings = vi.fn<(rings: readonly EditorRing[]) => Promise<boolean>>(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const then = (answer: () => void) => async () => {
          answer();
          await wait();
        };
        answers.push({
          yes: then(() => resolve(true)),
          no: then(() => resolve(false)),
          never: then(() => reject(new Error('timeout'))),
        });
      }),
  );
  const game = { drawRings, supports: (name: string) => names.includes(name) };
  const lists = () => drawRings.mock.calls.map(([list]) => list.map(({ id, state, at }) => ({ id, state, at })));
  return { game: game as Partial<GameFrameController> as never, drawRings, lists, last: () => answers.at(-1)! };
}
const placed = { one: [0.25, 0.25], two: [0.75, 0.25] } as const;
async function select(ring: ReturnType<typeof ringGame>, x = 0.25) {
  const editor = await openTools({ placed: { ...placed }, holds: ring.game });
  const hand = pointer(editor.surface(), 'mouse');
  hand.down(...on(x, 0.25));
  hand.up(...on(x, 0.25));
  await wait();
  return { editor, hand };
}
const selected = (id: string) => ({ id, state: 'selected', at: undefined });

it('asks nothing of a game that does not name rings', async () => {
  const ring = ringGame({ names: ['track'] });
  await select(ring);
  expect(ring.drawRings).not.toHaveBeenCalled();
  expect(rings()).toBe(1);
});

it('leaves its own ring out only once the game has drawn it, and keeps the handles', async () => {
  const ring = ringGame();
  await select(ring);
  expect(ring.lists()).toEqual([[selected('one')]]);
  expect(rings()).toBe(1);
  await ring.last().yes();
  expect(rings()).toBe(0);
  expect(document.querySelector('.ent .hdl.move')).not.toBeNull();
});

it('shows its own ring where the game says no, and where it never answers', async () => {
  const ring = ringGame();
  await select(ring);
  await ring.last().no();
  expect(rings()).toBe(1);
  expect(ring.drawRings).toHaveBeenCalledOnce();
  cleanUp();

  const silent = ringGame();
  await select(silent);
  await silent.last().never();
  expect(rings()).toBe(1);
  /* It may have drawn them after all. */
  expect(silent.lists().at(-1)).toEqual([]);
});

it('shows the ring of another thing until the game has drawn that one too', async () => {
  const ring = ringGame();
  const { editor } = await select(ring);
  await ring.last().yes();
  act(() => editor.session().setSelection(['one', 'two']));
  expect(rings()).toBe(1);
  await wait();
  expect(ring.lists().at(-1)).toEqual([selected('one'), selected('two')]);
  await ring.last().yes();
  expect(rings()).toBe(0);
});

it('has its own ring back for a thing selected again before the game has answered', async () => {
  const ring = ringGame();
  const { editor } = await select(ring);
  await ring.last().yes();
  act(() => editor.session().setSelection([]));
  await wait();
  expect(ring.lists().at(-1)).toEqual([]);
  act(() => editor.session().setSelection(['one']));
  expect(rings()).toBe(1);
  await ring.last().yes();
  expect(ring.lists().at(-1)).toEqual([selected('one')]);
  await ring.last().yes();
  expect(rings()).toBe(0);
});

it('tells where the ring is while the thing is carried, one list at a time, and the feet again after', async () => {
  const ring = ringGame();
  const { editor, hand } = await select(ring);
  await ring.last().yes();
  hand.down(...on(0.25, 0.25));
  hand.move(...on(0.4, 0.25));
  await wait();
  const count = ring.drawRings.mock.calls.length;
  hand.move(...on(0.5, 0.25));
  await wait();
  hand.move(...on(0.5, 0.5));
  await wait();
  expect(ring.drawRings).toHaveBeenCalledTimes(count);
  await ring.last().yes();
  expect(ring.lists().at(-1)).toEqual([{ id: 'one', state: 'selected', at: { x: 0.5, y: 0.5 } }]);
  await ring.last().yes();
  /* A spot without a floor. */
  editor.game.project.mockResolvedValue(null);
  hand.move(...on(0.5, 0.6));
  await wait();
  while (ring.lists().at(-1)![0]!.state !== 'refused') await ring.last().yes();
  expect(ring.lists().at(-1)![0]!.at!.y).toBeCloseTo(0.6);
  await ring.last().yes();
  expect(rings()).toBe(0);
  hand.up(...on(0.5, 0.6));
  await wait();
  await ring.last().yes();
  expect(ring.lists().at(-1)).toEqual([selected('one')]);
});

it('takes the rings away at Play, and asks for them again in Edit', async () => {
  const ring = ringGame();
  const { editor } = await select(ring);
  await ring.last().yes();
  editor.play(true);
  expect(ring.lists().at(-1)).toEqual([]);
  editor.play(false);
  await wait();
  expect(ring.lists().at(-1)).toEqual([selected('one')]);
  expect(rings()).toBe(1);
});

it('asks a game that loaded anew again, and shows its own ring until it has answered', async () => {
  const ring = ringGame();
  const { editor } = await select(ring);
  await ring.last().yes();
  expect(rings()).toBe(0);
  await editor.reload();
  expect(rings()).toBe(1);
  await wait();
  expect(ring.lists().at(-1)).toEqual([selected('one')]);
  await ring.last().yes();
  expect(rings()).toBe(0);
});
