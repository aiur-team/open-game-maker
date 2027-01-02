import type { ActionFrame, MultiplayerHooksV2, Snapshot } from '@ogm/contracts';

/** A game whose boards remember every press and its tick, so that one input that two pages see differently stays seen. */
export function createPressGame(seats: number) {
  let tick = 0;
  let boards = Array.from({ length: seats }, () => 0);
  /** The boards after every tick that this page has played. */
  const history = new Map<number, string>();
  const game = {
    history,
    restart() {
      tick = 0;
      boards = boards.map(() => 0);
      history.clear();
    },
    step(now: number, frames: readonly ActionFrame[]) {
      tick = now;
      for (const { playerIndex, actions } of frames)
        if (actions.jump === true) boards[playerIndex] = (Math.imul(boards[playerIndex]!, 31) + tick) | 0;
      history.set(tick, boards.join());
    },
    capture: ({ seat }: { seat?: number }): Snapshot => ({
      tick,
      state: seat === undefined ? {} : { seat, board: boards[seat] },
    }),
    restore({ state }: Snapshot) {
      const { seat, board } = state as { seat?: number; board?: number };
      if (seat !== undefined) boards[seat] = board!;
    },
    digest: () => boards,
    spawn() {},
    despawn() {},
    snapshot: () => ({ tick, state: {} }),
    applySnapshot() {},
    hud: () => ({}),
  };
  return game as typeof game & MultiplayerHooksV2;
}
