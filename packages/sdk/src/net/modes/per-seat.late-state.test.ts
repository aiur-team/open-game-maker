import type { GameManifest } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { createNetController } from '../index.js';
import { createFixtureGame, type FixtureGame } from '../test/fixture-game.js';

/*
 * An owner's slice always reaches the other seats one latency after its tick. The receiver must still apply it, or a
 * seat whose reconstruction went wrong stays wrong for the rest of the match (#3379); and it must not apply it when
 * the reconstruction already agreed, because restoring an older, correct slice undoes the inputs stepped since.
 */

const manifest = {
  inputs: { actions: { move: 'axis' } },
  net: { authority: 'per-seat', maxSeats: 2 },
} as unknown as GameManifest;

function seatZero(game: FixtureGame) {
  const controller = createNetController({
    manifest,
    hooks: game,
    localPlayerIndex: 0,
    send: () => undefined,
    acceptInput: () => undefined,
    syncPlayers: () => undefined,
    setLocalPlayerIndex: () => undefined,
    recordEvent: () => undefined,
    now: () => 1_000,
  });
  controller.handleMessage('net.start', {
    epoch: 'epoch-1',
    seed: 1,
    startAt: 0,
    primarySeat: 0,
    seats: [0, 1].map((seat) => ({
      seat,
      userId: `u${seat}`,
      name: `P${seat}`,
      team: 0,
      connected: true,
      ready: true,
      forfeited: false,
      spectator: false,
    })),
  });
  const step = (tick: number) => {
    controller.beforeStep(tick, []);
    game.step(tick, []);
    controller.afterStep(tick);
  };
  const publish = (tick: number, p: number) =>
    controller.handleMessage(
      'net.state',
      {
        epoch: 'epoch-1',
        seat: 1,
        seq: tick,
        tick,
        data: btoa(JSON.stringify({ tick, state: { seat: 1, p, score: 0 } })),
      },
      1,
    );
  return { step, publish };
}

describe('a published slice that lands after its tick', () => {
  it('is applied when it disagrees with what this seat reconstructed', () => {
    const game = createFixtureGame([0, 1]);
    const { step, publish } = seatZero(game);
    for (let tick = 1; tick <= 8; tick += 1) step(tick);

    publish(6, 4); // the owner was at 4 after tick 6; this seat reconstructed 0
    step(9);

    expect(game.owned(1).p).toBe(4);
  });

  it('leaves a matching reconstruction and everything stepped since alone', () => {
    const game = createFixtureGame([0, 1]);
    const { step, publish } = seatZero(game);
    for (let tick = 1; tick <= 8; tick += 1) step(tick);
    game.restore!({ tick: 8, state: { seat: 1, p: 2, score: 0 } }); // moves this seat stepped after tick 6
    const restores = game.restores();

    publish(6, 0);
    step(9);

    expect(game.restores()).toBe(restores);
    expect(game.owned(1).p).toBe(2);
  });
});
