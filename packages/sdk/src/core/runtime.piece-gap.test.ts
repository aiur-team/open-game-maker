import { afterEach, describe, expect, it, vi } from 'vitest';

import { SeededRng } from './rng.js';
import { createRuntimeRoom, type Link, type RoomOptions } from '../net/test/runtime-room.js';

/*
 * Catching up between pieces (#3881), measured over whole matches on the real live loop. Each seat's piece falls for
 * 1.5 s and rests 0.3 s, every seat at its own time. Every client watches every board: a hold or a sped-up tick while
 * a piece is falling counts on the board it falls on, the player's own or another's.
 */
const FALL_TICKS = 90;
const GAP_TICKS = 18;
const CYCLE = FALL_TICKS + GAP_TICKS;
/** A step that comes this much later than the one before stands out on screen. */
const HOLD_MS = 50;
const MATCH_MS = 60_000;
vi.setConfig({ testTimeout: 120_000 });

const falling = (seat: number, tick: number) => (tick + seat * 37) % CYCLE < FALL_TICKS;
const press = (seat: number, nowMs: number) => nowMs % (2_300 + seat * 300) < 400;

interface Measure {
  /** Stalls of a falling piece, summed over every board on every screen. */
  holds: number;
  holdMs: number;
  /** The same, on the screen of a player whose own piece did not fall. */
  othersHolds: number;
  /** Ticks run faster than real time while a piece was falling: the player's own, and another's. */
  fastTicks: number;
  othersFastTicks: number;
  /** The tick every client reached. */
  ticks: number;
  delay: number;
  stretchMs: number;
}

let room: ReturnType<typeof createRuntimeRoom> | undefined;

/** Pacing moves only when ticks run: every tick two clients both simulated ended the same on both. */
function expectSameMatch(): void {
  const [first, ...others] = room!.clients;
  for (const other of others) {
    for (const [tick, digest] of first!.game.history) {
      if (other.game.history.has(tick)) expect(other.game.history.get(tick), `tick ${tick}`).toBe(digest);
    }
  }
  for (const { controller } of room!.clients) expect(controller.diagnostics.desyncs).toBe(0);
}
afterEach(() => {
  room?.dispose();
  room = undefined;
});

type Options = Omit<RoomOptions, 'press' | 'afterStep'>;

/** `gaps` tells, per seat and tick, whether the game names a gap; without, it never calls `between`. */
function measure(options: Options, gaps?: (seat: number, tick: number) => boolean): Measure {
  const seats = options.fps.length;
  const last = new Map<number, { tick: number; ms: number }>();
  const result: Measure = {
    holds: 0,
    holdMs: 0,
    othersHolds: 0,
    fastTicks: 0,
    othersFastTicks: 0,
    ticks: 0,
    delay: 0,
    stretchMs: 0,
  };
  room = createRuntimeRoom({
    ...options,
    press,
    afterStep(seat, tick, nowMs, controller) {
      const before = last.get(seat);
      last.set(seat, { tick, ms: nowMs });
      if (gaps) controller.net.between(gaps(seat, tick));
      if (!before || tick !== before.tick + 1) return;
      // A slow screen's own frames are no hold: only what stands out against them counts.
      const stall = nowMs - before.ms < Math.max(HOLD_MS, 2_000 / options.fps[seat]!) ? 0 : nowMs - before.ms;
      for (let board = 0; board < seats; board += 1) {
        if (!falling(board, tick)) {
          if (board === seat) result.stretchMs += stall;
          continue;
        }
        if (stall > 0) {
          result.holds += 1;
          result.holdMs += stall;
          if (board !== seat) result.othersHolds += 1;
        }
        if (controller.pace > 1) result[board === seat ? 'fastTicks' : 'othersFastTicks'] += 1;
      }
    },
  });
  room.run(MATCH_MS);
  result.ticks = Math.min(...room.clients.map(({ runtime }) => runtime.clock.tick));
  result.delay = Math.max(...room.clients.map(({ controller }) => controller.diagnostics.inputDelayTicks));
  result.holdMs = Math.round(result.holdMs);
  result.stretchMs = Math.round(result.stretchMs);
  expectSameMatch();
  return result;
}

const lossy = (share: number, seed = 3) => {
  const rng = new SeededRng(seed);
  return () => rng.next() < share;
};
const HOME: Link = { latencyMs: 40, jitterMs: 20 };
const NORMAL: Link = { latencyMs: 80, jitterMs: 10 };
const FAR: Link = { latencyMs: 130, jitterMs: 60 };
const between = (seat: number, tick: number) => !falling(seat, tick);

function beforeAndAfter(options: Options): { before: Measure; after: Measure } {
  const before = measure(options);
  room?.dispose();
  return { before, after: measure(options, between) };
}

describe('catching up between pieces', () => {
  it('changes nothing that shows on a normal line (80 ms)', () => {
    const sums = { before: { holds: 0, fast: 0 }, after: { holds: 0, fast: 0 } };
    for (const seed of [1, 2, 3, 4, 5]) {
      const { before, after } = beforeAndAfter({ fps: [60, 60], link: NORMAL, seed });
      room?.dispose();
      for (const [key, run] of [
        ['before', before],
        ['after', after],
      ] as const) {
        sums[key].holds += run.holds;
        sums[key].fast += run.fastTicks + run.othersFastTicks;
      }
      expect(after.delay).toBe(before.delay);
      expect(Math.abs(after.ticks - before.ticks)).toBeLessThanOrEqual(5);
      expect(after.stretchMs).toBe(0);
    }
    // Measured: 36 holds before, 34 after; 78 sped-up ticks under a falling piece before, 5 after.
    expect(sums.after.holds).toBeLessThanOrEqual(sums.before.holds);
    expect(sums.after.fast).toBeLessThan(sums.before.fast);
  });

  it.each([
    { name: 'a far, jittery line', options: { fps: [60, 60], link: FAR } },
    { name: 'a 13-frames-a-second device', options: { fps: [60, 13], link: HOME } },
    { name: 'a device slower than the match', options: { fps: [60, 30], link: HOME, stepCostMs: [0, 19] } },
    { name: 'a device far slower than the match', options: { fps: [60, 20], link: HOME, stepCostMs: [0, 24] } },
    { name: '4 seats, one at 13 frames a second', options: { fps: [60, 60, 13, 60], link: HOME } },
  ] satisfies { name: string; options: Options }[])(
    'hardly ever speeds up a falling piece of the player with $name',
    ({ options }) => {
      const { before, after } = beforeAndAfter(options);
      expect(after.fastTicks).toBeLessThanOrEqual(Math.max(5, before.fastTicks * 0.05));
      // The match keeps its length: what is not caught up during a fall is caught up in a gap.
      expect(after.ticks).toBeGreaterThan(before.ticks * 0.95);
    },
  );

  // How long a match gets depends on which messages are lost, by 10 % and more, so this is the sum of many patterns.
  it.each([0.01, 0.05])(
    'hardly ever speeds up a falling piece of the player when %d of the messages are lost',
    (share) => {
      const sums = { before: { ticks: 0, fastTicks: 0 }, after: { ticks: 0, fastTicks: 0 } };
      for (let seed = 1; seed <= 12; seed += 1) {
        for (const [key, gaps] of [
          ['before', undefined],
          ['after', between],
        ] as const) {
          const run = measure({ fps: [60, 60], link: FAR, seed, lose: lossy(share, seed * 7919) }, gaps);
          room?.dispose();
          sums[key].ticks += run.ticks;
          sums[key].fastTicks += run.fastTicks;
        }
      }
      // Past a debt of 1 s catching up runs at once again, so some sped-up ticks stay.
      expect(sums.after.fastTicks).toBeLessThanOrEqual(sums.before.fastTicks * 0.05);
      // Measured: 93 % of the length is left at 1 % loss and 94 % at 5 %.
      expect(sums.after.ticks).toBeGreaterThan(sums.before.ticks * 0.9);
    },
  );

  it.each([
    { name: 'a device slower than the match', options: { fps: [60, 30], link: HOME, stepCostMs: [0, 19] } },
    { name: 'a device far slower than the match', options: { fps: [60, 20], link: HOME, stepCostMs: [0, 24] } },
  ] satisfies { name: string; options: Options }[])(
    'holds falling pieces less often with $name, on every board',
    ({ options }) => {
      const { before, after } = beforeAndAfter(options);
      // Measured: 939 holds before, 781 after (468 and 357 on the other board); 801 and 759 (399 and 360).
      expect(after.holds).toBeLessThan(before.holds);
      expect(after.othersHolds).toBeLessThan(before.othersHolds);
    },
  );

  it('catches up as before once a game names no gap for a long time', () => {
    const options: Options = { fps: [60, 30], link: HOME, stepCostMs: [0, 19] };
    const forgot = measure(options, (seat, tick) => tick < 120 && between(seat, tick));
    expect(forgot.fastTicks).toBeGreaterThan(0);
  });
});
