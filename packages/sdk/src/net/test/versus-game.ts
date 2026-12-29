import type { ActionFrame, MultiplayerHooks, MultiplayerHooksV2, Snapshot } from '@ogm/contracts';

/**
 * A small versus game with the shape that broke online (#3379): each seat owns a stack, a press clears rows and sends
 * garbage through shared state, a stack that tops out loses the round, and the first side to three rounds wins.
 *
 * Like a real game it keeps the last held button outside `capture`, so a missed or repeated input is a real difference.
 */
export const ROUNDS_TO_WIN = 3;
const TOP = 24;
const RISE_EVERY = 30;
const CLEAR = 4;
const GARBAGE = 2;
const WARNING_TICKS = 40;

interface Stack {
  height: number;
  clears: number;
  landed: number;
  /** Whether the seat's button was down on the last tick: part of its state, or a copy would see a second press. */
  held: boolean;
}

interface Shared {
  round: number;
  wins: number[];
  winner: number | null;
  queue: { to: number; landAt: number }[];
}

export interface VersusGame extends MultiplayerHooks, MultiplayerHooksV2 {
  step(tick: number, frames: readonly ActionFrame[]): void;
  stack(seat: number): Readonly<Stack>;
  shared(): Readonly<Shared>;
  /** Breaks one seat's copy without an input, as a game that is not deterministic would. */
  corrupt(seat: number, rows: number): void;
  /** A new match on the same page. */
  restart(): void;
  /** Digest after every tick this client simulated. */
  readonly history: ReadonlyMap<number, string>;
}

/** Garbage goes to the next seat round the table: with two, to the other one. */
export function createVersusGame(seats = 2): VersusGame {
  let tick = 0;
  const all = Array.from({ length: seats }, (_, seat) => seat);
  let stacks: Stack[] = all.map(fresh);
  let shared: Shared = { round: 1, wins: all.map(() => 0), winner: null, queue: [] };
  const history = new Map<number, string>();

  function settleRound(): void {
    const down = all.filter((seat) => stacks[seat]!.height >= TOP);
    if (down.length === 0) return;
    if (down.length === seats - 1) shared.wins[all.find((seat) => !down.includes(seat))!]! += 1;
    const side = shared.wins.findIndex((wins) => wins >= ROUNDS_TO_WIN);
    if (side >= 0) shared.winner = side;
    shared.round += 1;
    shared.queue = [];
    stacks = stacks.map((stack) => ({ ...stack, height: 0 }));
  }

  const digest = () => [
    tick,
    ...stacks.flatMap((stack) => [stack.height, stack.clears, stack.landed]),
    shared.round,
    ...shared.wins,
    shared.winner ?? -1,
    ...shared.queue.flatMap((attack) => [attack.to, attack.landAt]),
  ];

  return {
    history,
    step(stepTick, frames) {
      tick = stepTick;
      for (const frame of frames) {
        const pressed = frame.actions.jump === true;
        const stack = stacks[frame.playerIndex];
        if (!stack) continue;
        const edge = pressed && !stack.held;
        stack.held = pressed;
        if (shared.winner !== null || !edge || stack.height < CLEAR) continue;
        stack.height -= CLEAR;
        stack.clears += 1;
        shared.queue.push({ to: (frame.playerIndex + 1) % seats, landAt: tick + WARNING_TICKS });
      }
      if (shared.winner === null) {
        if (tick % RISE_EVERY === 0) for (const stack of stacks) stack.height += 1;
        for (const attack of shared.queue.filter(({ landAt }) => landAt <= tick)) {
          stacks[attack.to]!.height += GARBAGE;
          stacks[attack.to]!.landed += 1;
        }
        shared.queue = shared.queue.filter(({ landAt }) => landAt > tick);
        settleRound();
      }
      history.set(tick, digest().join());
    },
    restart() {
      tick = 0;
      stacks = all.map(fresh);
      shared = { round: 1, wins: all.map(() => 0), winner: null, queue: [] };
      history.clear();
    },
    stack: (seat) => ({ ...stacks[seat]! }),
    shared: () => structuredClone(shared),
    corrupt(seat, rows) {
      stacks[seat]!.height += rows;
    },
    capture: ({ seat }): Snapshot => ({
      tick,
      state: seat === undefined ? structuredClone(shared) : { seat, ...stacks[seat] },
    }),
    restore(snapshot) {
      const slice = snapshot.state as Partial<Shared & Stack & { seat: number }>;
      if (slice.seat === undefined) shared = structuredClone(snapshot.state) as Shared;
      else
        stacks[slice.seat] = {
          height: slice.height!,
          clears: slice.clears!,
          landed: slice.landed!,
          held: slice.held!,
        };
    },
    digest,
    spawn() {},
    despawn() {},
    snapshot: () => ({ tick, state: {} }),
    applySnapshot() {},
    hud: () => ({}),
  };
}

function fresh(): Stack {
  return { height: 0, clears: 0, landed: 0, held: false };
}
