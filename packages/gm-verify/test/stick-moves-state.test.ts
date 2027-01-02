import { expect, it } from 'vitest';
import type { Try } from '../app-capture/input-hands.js';
import { stickMovesState } from '../app-capture/stick-play.js';
import { playerPlace } from '../src/qa/stick-follow.js';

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

it('knows play by the place of a player that goes with the stick, also from a wall', async () => {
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
  const glide = (way: 1 | -1, { menu }: { menu: { x: number } }) => ({
    menu: { x: menu.x + ((way > 0 ? 1 : 0) - menu.x) * 0.9 },
  });
  expect(await play({ menu: { x: 0 } }, glide)).toBe(false);
  expect(await play({ tick: 0 }, (_way, { tick }: { tick: number }) => ({ tick: tick + 7 }))).toBe(false);
  expect(await play(undefined, () => undefined)).toBe(false);
});

it("knows the players' places of the three templates", () => {
  const places = ['.players.0.pos.x', '.players.player_0.position.0', '.entities.p0.p.0'];
  expect(places.every(playerPlace)).toBe(true);
  expect(['.menu.cursorX', '.menu.x', '.tick', '.players.0.score', '.entities.cursor.x'].some(playerPlace)).toBe(false);
});
