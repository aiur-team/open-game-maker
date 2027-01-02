import { expect, it } from 'vitest';
import type { Try } from '../app-capture/input-hands.js';
import { stickMovesState } from '../app-capture/stick-play.js';

/** A game whose state is what `push` leaves of it after each push. */
function play(state: unknown, push: (way: 1 | -1, state: never) => unknown): Promise<boolean> {
  let now = state;
  let tick = 0;
  const control = (name: string, way: 1 | -1): Try => ({
    name,
    press: async () => {
      now = push(way, now as never);
      return true;
    },
  });
  return stickMovesState(
    { waitForTimeout: async () => undefined },
    { tries: () => [control('move.right', 1), control('move.left', -1)] },
    { ask: async () => (now === undefined ? undefined : { tick: (tick += 1), state: now }) },
  );
}

it('knows play by a place that goes with the stick, however the game names it, also from a wall', async () => {
  let pushes = 0;
  const walk = (way: 1 | -1, { players }: { players: { p0: { position: number[] } } }) => {
    pushes += 1;
    const x = Math.min(5, players.p0.position[0]! + way * (1 + (pushes % 3) / 10));
    return { players: { p0: { position: [x, 1] } } };
  };
  expect(await play({ players: { p0: { position: [5, 1] } } }, walk)).toBe(true);
});

it("takes no menu's highlight, no clock and no game without a state for play", async () => {
  expect(await play({ line: 0 }, (way) => ({ line: way > 0 ? 1 : 0 }))).toBe(false);
  expect(await play({ tick: 0 }, (_way, { tick }: { tick: number }) => ({ tick: tick + 7 }))).toBe(false);
  expect(await play(undefined, () => undefined)).toBe(false);
});
