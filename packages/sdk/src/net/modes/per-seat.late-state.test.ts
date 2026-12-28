import type { GameManifest } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { createNetController } from '../index.js';
import { createFixtureGame, type FixtureGame } from '../test/fixture-game.js';

/*
 * An owner's slice always reaches the other seats one latency after its tick, so it misses the inputs stepped since.
 * One that differs tells the receiver to ask the owner for a copy on an exact tick, or a wrong board stays wrong for the
 * rest of the match (#3379). The late slice itself is never put in place: that turned right boards into wrong ones (#3868).
 */

const manifest = {
  inputs: { actions: { move: 'axis' } },
  net: { authority: 'per-seat', maxSeats: 2 },
} as unknown as GameManifest;

function seatZero(game: FixtureGame) {
  const asked: unknown[] = [];
  const controller = createNetController({
    manifest,
    hooks: game,
    localPlayerIndex: 0,
    send: (type, payload) => {
      if (type === 'net.recovery.request') asked.push(payload);
    },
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
  const answer = (tick: number, p: number) =>
    controller.handleMessage(
      'net.recovery',
      {
        epoch: 'epoch-1',
        scope: 'seat',
        seat: 1,
        tick,
        to: 0,
        snapshot: btoa(JSON.stringify({ tick, state: { seat: 1, p, score: 0 } })),
      },
      1,
    );
  const disagree = (tick: number) =>
    controller.handleMessage('net.checksum', { epoch: 'epoch-1', scope: 'shared', tick, sum: -1 }, 1);
  return { step, publish, answer, asked, disagree };
}

describe('a published slice that lands after its tick', () => {
  it('is never put in place: its owner is asked for a copy on an exact tick, and only that one is', () => {
    const game = createFixtureGame([0, 1]);
    const { step, publish, answer, asked } = seatZero(game);
    for (let tick = 1; tick <= 8; tick += 1) step(tick);

    publish(6, 4); // the owner was at 4 after tick 6; this seat reconstructed 0
    step(9);

    expect(game.owned(1).p).toBe(0);
    expect(asked).toEqual([{ epoch: 'epoch-1', scope: 'seat', seat: 1, tick: 9 }]);
    answer(9, 5);
    expect(game.owned(1).p).toBe(5);
  });

  it('is applied when it arrives in time for its own tick', () => {
    const game = createFixtureGame([0, 1]);
    const { step, publish, asked } = seatZero(game);
    for (let tick = 1; tick <= 11; tick += 1) step(tick);
    publish(12, 4);
    step(12);

    expect(game.owned(1).p).toBe(4);
    expect(asked).toEqual([]);
  });

  it('starts one repair, and another only after the checksums disagreed again', () => {
    const game = createFixtureGame([0, 1]);
    const { step, publish, answer, asked, disagree } = seatZero(game);
    for (let tick = 1; tick <= 8; tick += 1) step(tick);
    publish(6, 4);
    step(9);
    answer(9, 0);
    for (let tick = 10; tick <= 31; tick += 1) {
      if (tick % 6 === 2) publish(tick - 2, 4);
      step(tick);
    }
    expect(asked).toHaveLength(1);

    disagree(30);
    publish(30, 4);
    step(32);
    expect(asked).toHaveLength(2);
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
