import type { ActionFrame, GameInstance, GameManifest } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { FixedClock, STEP_MS } from './clock.js';
import { EventRing } from './events.js';
import type { SdkHostApi } from './host-api.js';
import { RuntimeImpl } from './runtime.js';
import { createNetController, type NetController } from '../net/index.js';
import { createFixtureGame, type FixtureGame } from '../net/test/fixture-game.js';

/*
 * Two real runtimes over a one-way delayed link (#3379). The loopback harness delays the simulation itself, so it
 * could never catch a runtime that steps the local frame in the tick it samples it: every remote frame then lands one
 * latency late, the remote seat is reconstructed from no input, and the two clients disagree on who won.
 */

const manifest = {
  inputs: { actions: { move: 'axis', jump: 'button' } },
  net: { authority: 'per-seat', maxSeats: 2 },
} as unknown as GameManifest;
const STATE_EVERY_TICKS = 6; // the default 10 Hz seatStateHz
const PLAY_TICKS = 600;

function input(seat: number, tick: number): ActionFrame['actions'] {
  if (tick >= PLAY_TICKS) return { move: 0, jump: false };
  const period = seat === 0 ? 40 : 55;
  return { move: Math.floor(tick / period) % 2 === 0 ? 1 : -1, jump: tick % (seat === 0 ? 37 : 23) === 0 };
}

function runMatch(latencyTicks: number) {
  const time = { now: 0, tick: 0 };
  const queue: { due: number; to: number; type: string; payload: unknown }[] = [];
  const seats = [0, 1].map((seat) => {
    // `view` (declared by the secret) keeps every seat slice out of a shared recovery, so only the owner's published
    // slice can correct a seat, as in a game whose checksum does not cover the whole board.
    const game: FixtureGame = createFixtureGame([0, 1], { localSeat: seat, secret: `seat-${seat}` });
    const runtime = new RuntimeImpl(
      { net: game } as unknown as GameInstance<unknown, unknown>,
      {
        dispatchInput: () => undefined,
        settings: { onChange: () => () => undefined },
        textEntry: { open: async () => null },
      } as unknown as SdkHostApi,
      'draft',
      'play',
      new EventRing(),
      () => undefined,
      new FixedClock(),
    );
    const controller: NetController = createNetController({
      manifest,
      hooks: game,
      localPlayerIndex: seat,
      send: (type, payload) => queue.push({ due: time.tick + latencyTicks, to: 1 - seat, type, payload }),
      acceptInput: () => undefined,
      syncPlayers: () => undefined,
      setLocalPlayerIndex: () => undefined,
      recordEvent: () => undefined,
      now: () => time.now,
      pauseClock: () => runtime.clock.pause(),
      resumeClock: () => runtime.clock.resume(),
      resetClock: (tick) => runtime.clock.reset(tick),
    });
    runtime.installNet(controller);
    runtime.setLocalPlayerIndex(seat);
    runtime.onStep((_dt, frames) => game.step(runtime.clock.tick, frames));
    return { seat, game, runtime, controller };
  });

  const start = {
    epoch: 'epoch-1',
    mode: 'per-seat' as const,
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
  };
  for (const { controller } of seats) controller.handleMessage('net.start', start);

  // Every tick: the receiver's view of the other seat, minus the owner's own value, for both seats.
  const drift: number[] = [];
  for (let tick = 1; tick <= PLAY_TICKS + 120; tick += 1) {
    time.tick = tick;
    time.now = tick * STEP_MS;
    for (const message of queue.filter((entry) => entry.due <= tick)) {
      queue.splice(queue.indexOf(message), 1);
      seats[message.to]!.controller.handleMessage(message.type, message.payload, 1 - message.to);
    }
    for (const { seat, runtime } of seats) {
      runtime.acceptHostFrame({ playerIndex: seat, tick, source: 'gamepad', actions: input(seat, tick) });
      runtime.advance(STEP_MS);
    }
    for (const owner of [0, 1]) {
      drift.push(Math.abs(seats[1 - owner]!.game.owned(owner).p - seats[owner]!.game.owned(owner).p));
    }
  }
  return { seats, drift };
}

const board = (game: FixtureGame, seat: number) => ({ p: game.owned(seat).p, score: game.owned(seat).score });
const winner = (game: FixtureGame) => (game.owned(0).score > game.owned(1).score ? 0 : 1);

describe('per-seat over the real runtime', () => {
  it.each([1, 2])('reconstructs the other seat exactly at %i tick(s) of one-way latency', (latencyTicks) => {
    const { seats, drift } = runMatch(latencyTicks);

    // A frame waits up to one tick for its batch, so with the default 3-tick delay a link of up to 2 ticks delivers
    // every remote frame before its tick: nothing is ever repeated or late.
    expect(Math.max(...drift)).toBe(0);
    for (const { controller } of seats) {
      expect(controller.diagnostics).toMatchObject({ lateInputs: 0, desyncs: 0, recoveries: 0 });
    }
    expect(seats[0]!.game.owned(1).score).toBeGreaterThan(0);
    expect(board(seats[1]!.game, 0)).toEqual(board(seats[0]!.game, 0));
    expect(board(seats[0]!.game, 1)).toEqual(board(seats[1]!.game, 1));
    expect(winner(seats[0]!.game)).toBe(winner(seats[1]!.game));
  });

  it.each([3, 4, 5, 6])(
    'corrects the other seat within one publish interval at %i ticks of latency',
    (latencyTicks) => {
      const { seats, drift } = runMatch(latencyTicks);

      // Past the input delay a frame can land late and the gap repeats the previous move, which may point the other
      // way (2 units a tick). The owner's next published slice, applied however late it lands, must still pull the
      // seat back, so the reconstruction never strays by more than one publish interval plus the link of such ticks;
      // a seat that is never corrected drifts without bound.
      expect(seats.some(({ controller }) => controller.diagnostics.lateInputs > 0)).toBe(true);
      expect(Math.max(...drift)).toBeLessThanOrEqual(2 * (STATE_EVERY_TICKS + latencyTicks));
      expect(board(seats[1]!.game, 0)).toEqual(board(seats[0]!.game, 0));
      expect(board(seats[0]!.game, 1)).toEqual(board(seats[1]!.game, 1));
      expect(winner(seats[0]!.game)).toBe(winner(seats[1]!.game));
    },
  );
});
