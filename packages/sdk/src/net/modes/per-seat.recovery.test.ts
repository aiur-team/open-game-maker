import type { GameManifest } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { encodeBase64, packJson } from '../codec.js';
import { createNetController } from '../index.js';
import { createFixtureGame, type FixtureGame } from '../test/fixture-game.js';

/*
 * A seat is the authority for its own slice. A shared recovery answer bundles every seat's slice as the arbiter
 * reconstructs it, so the requester must keep its own: restoring the arbiter's copy over it replaced a Blobs guest's
 * real board about once a second, and the guest's clears never reached the host (#3424).
 */

const manifest = {
  inputs: { actions: { move: 'axis' } },
  net: { authority: 'per-seat', maxSeats: 2 },
} as unknown as GameManifest;

function seat(localSeat: number, game: FixtureGame) {
  const controller = createNetController({
    manifest,
    hooks: game,
    localPlayerIndex: localSeat,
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
    seats: [0, 1].map((index) => ({
      seat: index,
      userId: `u${index}`,
      name: `P${index}`,
      team: 0,
      connected: true,
      ready: true,
      forfeited: false,
      spectator: false,
    })),
  });
  return controller;
}

function answer(scope: 'shared' | 'seat', state: Record<string, unknown>, slice?: number) {
  return {
    epoch: 'epoch-1',
    scope,
    tick: 10,
    ...(slice === undefined ? {} : { seat: slice }),
    snapshot: encodeBase64(packJson({ tick: 10, state }, 64 * 1024, 'recovery')),
  };
}

describe('per-seat shared recovery', () => {
  it('keeps the requester’s own slice and takes the arbiter’s copy of every other seat', () => {
    const game = createFixtureGame([0, 1]);
    const guest = seat(1, game);
    game.restore!({ tick: 0, state: { seat: 1, p: 7, score: 3 } });

    // The arbiter's shared answer: the shared slice, then its copy of seat 0 (its own) and of seat 1 (the guest).
    guest.handleMessage('net.recovery', answer('shared', { round: 2, boardSum: 4 }), 0);
    guest.handleMessage('net.recovery', answer('seat', { seat: 0, p: 5, score: 1 }, 0), 0);
    guest.handleMessage('net.recovery', answer('seat', { seat: 1, p: 0, score: 0 }, 1), 0);

    expect(game.owned(1)).toEqual({ p: 7, score: 3 });
    expect(game.owned(0)).toEqual({ p: 5, score: 1 });
    expect(game.shared()).toEqual({ round: 2, boardSum: 4 });
  });
});
