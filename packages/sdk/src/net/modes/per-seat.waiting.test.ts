import { LIMITS_V2, type GameManifest, type NetSeat } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { createNetController, describeWaiting, WAIT_LABEL_AFTER_MS, WAIT_RING_AFTER_MS } from '../index.js';
import { createFixtureGame } from '../test/fixture-game.js';
import { createLoopbackMatch } from '../test/loopback.js';
import { createRuntimeRoom } from '../test/runtime-room.js';

const manifest = {
  inputs: { actions: { move: 'axis' } },
  net: { authority: 'per-seat', maxSeats: 4 },
} as unknown as GameManifest;

function makeSeat(seat: number, name: string, extra: Partial<NetSeat> = {}): NetSeat {
  return {
    seat,
    userId: `u${seat}`,
    name,
    team: 0,
    connected: true,
    ready: true,
    forfeited: false,
    spectator: false,
    ...extra,
  };
}

function seatedController(
  localSeat: number,
  seats: readonly NetSeat[],
  now: () => number,
  send: (type: string, payload: unknown) => void = () => undefined,
) {
  const game = createFixtureGame(seats.map((entry) => entry.seat));
  const controller = createNetController({
    manifest,
    hooks: game,
    localPlayerIndex: localSeat,
    send,
    acceptInput: () => undefined,
    syncPlayers: () => undefined,
    setLocalPlayerIndex: () => undefined,
    recordEvent: () => undefined,
    now,
  });
  controller.handleMessage('net.start', {
    epoch: 'epoch-1',
    mode: 'per-seat',
    seed: 1,
    startAt: 0,
    primarySeat: 0,
    seats,
  });
  return { controller, game };
}

function deliverInput(controller: ReturnType<typeof createNetController>, seat: number, tick: number): void {
  controller.handleMessage(
    'net.inputs',
    { epoch: 'epoch-1', seat, firstTick: tick, frames: [{ seq: tick, tick, axes: [0], buttons: 0 }] },
    seat,
  );
}

it('shows nothing at 0.29 s, a ring at 0.3 s, the name at 1 s, and clears when input arrives', () => {
  let now = 1_000;
  const { controller, game } = seatedController(0, [makeSeat(0, 'Alice'), makeSeat(1, 'Bob')], () => now);
  expect(controller.net.waiting).toBeNull();
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({ ring: false, label: null });

  expect(controller.canStep(1)).toBe(false);

  now = 1_290;
  expect(controller.canStep(1)).toBe(false);
  expect(controller.net.waiting).toEqual({ seats: [1], waitingMs: 290, sinceMs: 1_000 });
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({ ring: false, label: null });

  now = 1_300;
  expect(controller.canStep(1)).toBe(false);
  expect(controller.net.waiting).toEqual({ seats: [1], waitingMs: 300, sinceMs: 1_000 });
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({ ring: true, label: null });

  now = 2_000;
  expect(controller.canStep(1)).toBe(false);
  expect(controller.net.waiting).toEqual({ seats: [1], waitingMs: 1_000, sinceMs: 1_000 });
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({
    ring: true,
    label: 'Waiting for Bob',
  });

  now = 2_017;
  deliverInput(controller, 1, 1);
  expect(controller.canStep(1)).toBe(true);
  controller.beforeStep(1, []);
  game.step(1, []);
  controller.afterStep(1);
  expect(controller.net.waiting).toBeNull();
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({ ring: false, label: null });
  controller.dispose();
});

it('tracks two late seats, narrows as one arrives, and clears once both arrive', () => {
  let now = 2_000;
  const seats = [makeSeat(0, 'Alice'), makeSeat(1, 'Bob'), makeSeat(2, 'Carol')];
  const { controller, game } = seatedController(0, seats, () => now);

  expect(controller.canStep(1)).toBe(false);
  now = 3_000;
  expect(controller.canStep(1)).toBe(false);
  expect(controller.net.waiting).toEqual({ seats: [1, 2], waitingMs: 1_000, sinceMs: 2_000 });
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({
    ring: true,
    label: 'Waiting for Bob and Carol',
  });

  now = 3_100;
  deliverInput(controller, 1, 1);
  expect(controller.canStep(1)).toBe(false);
  expect(controller.net.waiting).toEqual({ seats: [2], waitingMs: 1_100, sinceMs: 2_000 });
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({
    ring: true,
    label: 'Waiting for Carol',
  });

  now = 3_200;
  deliverInput(controller, 2, 1);
  expect(controller.canStep(1)).toBe(true);
  controller.beforeStep(1, []);
  game.step(1, []);
  controller.afterStep(1);
  expect(controller.net.waiting).toBeNull();
  controller.dispose();
});

it('tells the app whom it waits for once per change, and that the wait ended', () => {
  let now = 2_000;
  const sent: unknown[] = [];
  const seats = [makeSeat(0, 'Alice'), makeSeat(1, 'Bob'), makeSeat(2, 'Carol')];
  const { controller, game } = seatedController(
    0,
    seats,
    () => now,
    (type, payload) => {
      if (type === 'net.waiting') sent.push(payload);
    },
  );

  for (const at of [2_000, 2_016, 2_033]) {
    now = at;
    expect(controller.canStep(1)).toBe(false);
  }
  deliverInput(controller, 1, 1);
  expect(controller.canStep(1)).toBe(false);
  deliverInput(controller, 2, 1);
  expect(controller.canStep(1)).toBe(true);
  controller.beforeStep(1, []);
  game.step(1, []);
  controller.afterStep(1);
  expect(sent).toEqual([{ seats: [1, 2] }, { seats: [2] }, { seats: [] }]);

  // A new wait is told again. A page that goes away mid-wait tells nothing: the app drops it when the frame loads again.
  expect(controller.canStep(2)).toBe(false);
  controller.dispose();
  expect(sent.slice(3)).toEqual([{ seats: [1, 2] }]);
});

it('reports an offline seat without counting an input stall and returns null after end or for spectators', () => {
  let now = 1_000;
  const { controller } = seatedController(
    0,
    [makeSeat(0, 'Alice'), makeSeat(1, 'Bob', { connected: false })],
    () => now,
  );
  expect(controller.canStep(1)).toBe(false);
  expect(controller.diagnostics.stalls).toBe(0);

  now = 2_000;
  expect(controller.net.waiting).toEqual({ seats: [1], waitingMs: 1_000, sinceMs: 1_000 });
  expect(describeWaiting(controller.net.waiting, controller.net.seats)).toEqual({
    ring: true,
    label: 'Waiting for Bob',
  });

  controller.handleMessage('net.epoch.end', { epoch: 'epoch-1', tick: 0 });
  expect(controller.net.waiting).toBeNull();
  controller.dispose();

  const spectator = seatedController(1, [makeSeat(0, 'Alice'), makeSeat(1, 'Watcher', { spectator: true })], () => now);
  expect(spectator.controller.canStep(1)).toBe(true);
  expect(spectator.controller.net.waiting).toBeNull();
  spectator.controller.dispose();
});

it('keeps ticks and digests identical with and without reading waiting state during a stall', () => {
  const run = (observe: boolean) => {
    const room = createRuntimeRoom({
      fps: [60, 60],
      link: { latencyMs: 40, jitterMs: 20 },
      seed: 3,
      press: (seat, nowMs) => nowMs % (seat === 0 ? 2_300 : 2_900) < 400,
    });
    const seen = { hidden: false, ring: false, label: '' };
    try {
      if (observe) {
        room.clients[0]!.runtime.onFrame(() => {
          const wait = room.clients[0]!.controller.net.waiting;
          if (!wait) return;
          const display = describeWaiting(wait, room.clients[0]!.controller.net.seats);
          if (wait.waitingMs < WAIT_RING_AFTER_MS && !display.ring && display.label === null) seen.hidden = true;
          if (
            wait.waitingMs >= WAIT_RING_AFTER_MS &&
            wait.waitingMs < WAIT_LABEL_AFTER_MS &&
            display.ring &&
            display.label === null
          ) {
            seen.ring = true;
          }
          if (wait.waitingMs >= WAIT_LABEL_AFTER_MS && display.label) seen.label = display.label;
        });
      }
      room.run(5_000);
      room.freeze(1);
      room.run(2_000);
      room.thaw(1);
      room.run(2_000);
      return {
        seen,
        waitingAfter: room.clients[0]!.controller.net.waiting,
        ticks: room.clients.map(({ runtime }) => runtime.clock.tick),
        histories: room.clients.map(({ game }) => [...game.history.entries()]),
        digests: room.clients.map(({ controller }) => [...controller.net.digest()]),
      };
    } finally {
      room.dispose();
    }
  };

  const without = run(false);
  const withRead = run(true);
  expect(withRead.seen).toEqual({ hidden: true, ring: true, label: 'Waiting for P1' });
  expect(withRead.waitingAfter).toBeNull();
  expect(withRead.ticks).toEqual(without.ticks);
  expect(withRead.histories).toEqual(without.histories);
  expect(withRead.digests).toEqual(without.digests);
});

it('keeps wire checksums identical on loopback with and without reading waiting state', () => {
  const run = (observe: boolean) => {
    const games = [createFixtureGame([0, 1]), createFixtureGame([0, 1])];
    const loopback = createLoopbackMatch({
      manifest,
      seats: 2,
      game: (seat) => games[seat]!,
      link: { latencyMs: 20, lossPct: 5, seed: 7 },
    });
    try {
      loopback.start();
      for (let step = 0; step < 300; step += 1) {
        loopback.advance(1);
        if (observe) {
          describeWaiting(loopback.seat(0).net.waiting, loopback.seat(0).net.seats);
          describeWaiting(loopback.seat(1).net.waiting, loopback.seat(1).net.seats);
        }
      }
      return {
        ticks: games.map((game) => game.tick()),
        digests: [loopback.seat(0).net.digest(), loopback.seat(1).net.digest()],
        checksums: loopback.messages().filter((message) => message.type === 'net.checksum'),
      };
    } finally {
      loopback.dispose();
    }
  };

  const without = run(false);
  const withRead = run(true);
  expect(withRead.checksums.length).toBeGreaterThan(0);
  expect(withRead).toEqual(without);
});

it('sends input that was asked for ahead of its own tick at once and when it gets there, not with every tick between', () => {
  const sent: { type: string; payload: unknown }[] = [];
  const seats = [makeSeat(0, 'Alice'), makeSeat(1, 'Bob')];
  const { controller, game } = seatedController(
    1,
    seats,
    () => 0,
    (type, payload) => sent.push({ type, payload }),
  );
  sent.length = 0;
  /* Seat 0 is ahead and waits for tick 3. A repeat with every tick until then overran the room's limit (#5325). */
  controller.handleMessage('net.recovery.request', { epoch: 'epoch-1', scope: 'seat', tick: 3, seat: 1 }, 0);
  for (const tick of [1, 2, 3]) {
    deliverInput(controller, 0, tick);
    controller.beforeStep(tick, []);
    game.step(tick, []);
    controller.afterStep(tick);
  }
  const resent = sent.filter(
    ({ type, payload }) => type === 'net.inputs' && (payload as { firstTick: number }).firstTick === 3,
  );
  expect(resent).toHaveLength(2);
  expect(sent.filter(({ type }) => type === 'net.recovery')).toMatchObject([{ payload: { tick: 3, seat: 1, to: 0 } }]);
  controller.dispose();
});

it.each([1, 2, 3, 4])('goes on for good after a line that stood still for five seconds (run %i)', (seed) => {
  const [stallAt, flowsAt] = [5_000, 10_000];
  const perSec: number = LIMITS_V2.inputsPerSec;
  const buckets = [0, 1].map(() => ({ tokens: perSec, atMs: 0 }));
  const lastStep: number[] = [];
  let refused = 0;
  let longestStand = 0;
  const room = createRuntimeRoom({
    fps: [60, 60],
    seed,
    press: (seat, nowMs) => nowMs % (2_300 + seat * 300) < 400,
    link: (nowMs) => ({ latencyMs: nowMs >= stallAt && nowMs < flowsAt ? flowsAt - nowMs : 20, jitterMs: 10 }),
    refuse(nowMs, sender, type) {
      if (type !== 'net.inputs') return false;
      const bucket = buckets[sender]!;
      bucket.tokens = Math.min(perSec, bucket.tokens + ((nowMs - bucket.atMs) / 1_000) * perSec);
      bucket.atMs = nowMs;
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return false;
      }
      refused += 1;
      return true;
    },
    afterStep(seat, _tick, nowMs) {
      if (lastStep[seat]! > flowsAt + 150) longestStand = Math.max(longestStand, nowMs - lastStep[seat]!);
      lastStep[seat] = nowMs;
    },
  });
  room.run(flowsAt + 5_000);
  const ticks = room.clients.map(({ runtime }) => runtime.clock.tick);
  room.dispose();
  // The match starts after one second: 4 s before the stall and nearly 5 s after it, at 60 ticks a second.
  expect(Math.min(...ticks)).toBeGreaterThan(510);
  expect(refused).toBe(0);
  expect(longestStand).toBeLessThan(WAIT_RING_AFTER_MS);
});
