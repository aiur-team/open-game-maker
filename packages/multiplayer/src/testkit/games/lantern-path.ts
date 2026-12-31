import type { MultiplayerManifest } from '../../manifest.js';
import type { SharedStepsGame } from '../../play.js';
import type { Seat } from '../../seats.js';
import { randomFrom } from '../network.js';

/** Made up for the test kit. Players walk on a small grid and light lamps. Every device works out the same match. */
export const lanternPathManifest: MultiplayerManifest = {
  version: 1,
  seats: { min: 2, max: 4 },
  play: { way: 'shared-steps', stepsPerSecond: 60, inputDelaySteps: 3 },
  lateJoin: 'watch',
  holdSeatSeconds: 20,
  channels: { wave: { delivery: 'reliable-ordered', maxBytes: 16, perSecond: 5 } },
};

const SIZE = 8;
const MOVES = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

interface State {
  /** Shared random numbers are part of the match, or a copy would go on with others. */
  random: number;
  lamp: [number, number];
  walkers: { seat: Seat; x: number; y: number; lit: number }[];
}

/** `bot` makes this player's moves, so that a run needs nobody at the keys. */
export function lanternPath(bot: number): SharedStepsGame & { readonly state: State } {
  const choose = randomFrom(bot);
  const state: State = { random: 0, lamp: [0, 0], walkers: [] };
  const draw = (below: number) => {
    state.random = (Math.imul(state.random, 1_664_525) + 1_013_904_223) >>> 0;
    return (state.random >>> 16) % below;
  };
  return {
    state,
    begin({ seed, seats }) {
      state.random = seed;
      state.walkers = seats.map((seat) => ({ seat, x: seat, y: seat, lit: 0 }));
      state.lamp = [draw(SIZE), draw(SIZE)];
    },
    input: (step) => (step % 4 === 0 ? Uint8Array.of(Math.floor(choose() * MOVES.length)) : new Uint8Array()),
    step(_step, inputs) {
      for (const walker of state.walkers) {
        const [dx, dy] = MOVES[inputs.get(walker.seat)?.[0] ?? 0] ?? MOVES[0];
        walker.x = (walker.x + dx + SIZE) % SIZE;
        walker.y = (walker.y + dy + SIZE) % SIZE;
        if (walker.x !== state.lamp[0] || walker.y !== state.lamp[1]) continue;
        walker.lit += 1;
        state.lamp = [draw(SIZE), draw(SIZE)];
      }
    },
    save: () => new TextEncoder().encode(JSON.stringify(state)),
    load: (copy) => void Object.assign(state, JSON.parse(new TextDecoder().decode(copy))),
    digest() {
      let sum = 2_166_136_261;
      const add = (value: number) => (sum = Math.imul(sum ^ value, 16_777_619) >>> 0);
      [state.random, ...state.lamp].forEach(add);
      for (const { seat, x, y, lit } of state.walkers) [seat, x, y, lit].forEach(add);
      return sum;
    },
  };
}
