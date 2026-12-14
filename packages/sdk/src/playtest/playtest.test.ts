import { describe, expect, it } from 'vitest';

import { SeededRng } from '../core/rng.js';
import {
  cellKey,
  compareRuns,
  createChargeHold,
  createReactionQueue,
  createSight,
  createTapper,
  createThumbStick,
  fieldOfView,
  formatComparison,
  playRun,
  type PlaytestSubject,
  type RunReport,
} from './index.js';

const seeded = (seed: number) => {
  const rng = new SeededRng(seed);
  return () => rng.next();
};

/** A walled 13x9 room split by an inner wall at x = 6 with one gap at z = 1 (0 void, 1 floor, 2 wall). */
const splitRoom = () =>
  Array.from({ length: 9 }, (_, z) =>
    Array.from({ length: 13 }, (_, x) => (x === 0 || z === 0 || x === 12 || z === 8 || (x === 6 && z !== 1) ? 2 : 1)),
  );

describe('playtest sight', () => {
  it('a cell behind a wall is out of view until the hero walks round to it', () => {
    // Why: a bot that decides from cells a player can't see plays better than a person, so its runs mislead.
    const tiles = splitRoom();
    const sight = createSight({ radius: 7.5 });
    expect(sight.look(tiles, 3, 5).inView(9, 5)).toBe(false);
    expect(sight.look(tiles, 7, 2).inView(9, 5)).toBe(true);
  });

  it('sees no further than its radius in an open room', () => {
    const tiles = Array.from({ length: 9 }, () => Array.from({ length: 30 }, () => 1));
    const view = createSight({ radius: 5 }).look(tiles, 2, 4);
    expect(view.inView(7, 4)).toBe(true);
    expect(view.inView(8, 4)).toBe(false);
  });

  it('shows the face of a wall beside a floor cell in view, not the wall behind it', () => {
    const tiles = [
      [2, 2, 2, 2, 2],
      [2, 1, 1, 2, 1],
      [2, 2, 2, 2, 2],
    ];
    const bytes = fieldOfView(tiles, 1, 1, { radius: 6 });
    expect(bytes[1 * 5 + 3]).toBe(1); // the wall between
    expect(bytes[1 * 5 + 4]).toBe(0); // the floor beyond it
  });

  it('remembers what it saw, lists the frontier to explore, and forgets on a new floor', () => {
    const tiles = splitRoom();
    const sight = createSight({ radius: 7.5 });
    sight.look(tiles, 3, 5);
    sight.look(tiles, 3, 4);
    expect(sight.hasSeen(3, 5)).toBe(true);
    expect(sight.hasSeen(9, 5)).toBe(false);
    // The gap at (6, 1) leads on to unseen floor; nothing else on the left side does.
    const frontier = sight.frontier(tiles).map((cell) => cellKey(cell.x, cell.z));
    expect(frontier.length).toBeGreaterThan(0);
    expect(frontier.every((key) => Number(key.split(',')[0]) >= 5)).toBe(true);
    sight.forget();
    expect(sight.seen.size).toBe(0);
  });

  it("uses the game's own field of view when given one, once per floor cell", () => {
    const tiles = splitRoom();
    let calls = 0;
    const sight = createSight({
      radius: 1,
      view: (grid, x, z) => {
        calls++;
        const out = new Uint8Array(13 * 9);
        out[z * 13 + x] = 1;
        return out;
      },
    });
    expect([...sight.look(tiles, 3.2, 4.9).cells]).toEqual(['3,5']);
    sight.look(tiles, 2.8, 5.1);
    expect(calls).toBe(1);
  });
});

describe('playtest human input', () => {
  it('the thumb stick eases in from rest and turns no faster than a thumb', () => {
    const stick = createThumbStick({ random: seeded(5), wobble: 0 });
    stick.steer(1, 0);
    expect(Math.hypot(stick.read().x, stick.read().y)).toBeLessThan(0.5); // ramps in rather than jumping to full tilt
    for (let i = 0; i < 30; i++) stick.steer(1, 0);
    expect(stick.read().x).toBeGreaterThan(0.9);
    // A full reverse turns at most 9 rad/s: after one tick the stick still points mostly the old way.
    stick.steer(-1, 0);
    const turned = stick.read();
    expect(Math.atan2(turned.y, turned.x)).toBeCloseTo(9 / 60, 5);
    // Letting go falls back to centre within a fraction of a second.
    for (let i = 0; i < 10; i++) stick.steer(0, 0);
    expect(stick.read()).toEqual({ x: 0, y: 0 });
  });

  it('the thumb stick wobbles a little off the wanted line', () => {
    const stick = createThumbStick({ random: seeded(2) });
    const angles = Array.from({ length: 60 }, () => {
      stick.steer(1, 0);
      const s = stick.read();
      return Math.atan2(s.y, s.x);
    }).slice(20);
    expect(angles.some((a) => Math.abs(a) > 1e-4)).toBe(true);
    expect(angles.every((a) => Math.abs(a) < 0.2)).toBe(true);
  });

  it('taps attack at an uneven rhythm, one tick down at a time', () => {
    const tapper = createTapper({ random: seeded(7) });
    const presses: number[] = [];
    let last = false;
    for (let tick = 0; tick < 600; tick++) {
      const down = tapper.tap(tick);
      if (down) {
        expect(last).toBe(false);
        presses.push(tick);
      }
      last = down;
    }
    const gaps = presses.slice(1).map((tick, i) => tick - presses[i]!);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(12);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(22);
    expect(new Set(gaps).size).toBeGreaterThan(1);
  });

  it('holds to charge, then lets go once the charge is full', () => {
    const charge = createChargeHold({ seconds: 0.5 });
    const held = Array.from({ length: 33 }, () => charge.hold());
    const release = held.indexOf(false);
    expect(release).toBe(32); // 0.5 s + 0.05 s at 60 ticks a second
    expect(held.slice(0, release).every(Boolean)).toBe(true);
    expect(charge.charging).toBe(false); // let go: the next hold starts a new charge
  });

  it('acts on a telegraph only after a 200-320 ms reaction, and the same seed reacts the same', () => {
    // Why: a bot that blocks on the first frame of a wind-up survives better than any thumb can.
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const queue = createReactionQueue({ random: seeded(seed) });
      expect(queue.ms).toBeGreaterThanOrEqual(200);
      expect(queue.ms).toBeLessThanOrEqual(320);
      let first = -1;
      for (let tick = 100; tick < 200 && first < 0; tick++) {
        queue.see(tick, ['goblin']);
        if (queue.noticed('goblin', tick)) first = tick;
      }
      expect(first - 100).toBe(queue.ticks);
      expect(createReactionQueue({ random: seeded(seed) }).ms).toBe(queue.ms);
    }
  });

  it('drops a telegraph past its window and starts a new clock for the next one', () => {
    const queue = createReactionQueue({ random: seeded(1) });
    queue.see(0, ['a']);
    expect(queue.noticed('a', 89)).toBe(true);
    expect(queue.noticed('a', 90)).toBe(false);
    queue.see(90, ['a']);
    expect(queue.noticed('a', 91)).toBe(false);
    expect(queue.noticed('a', 90 + queue.ticks)).toBe(true);
    expect(queue.noticed('b', 90 + queue.ticks)).toBe(false);
  });
});

/** A toy game: the hero clears a floor every 2 s and loses a heart every `hurtEvery` ticks. */
function toyGame(seed: number, hurtEvery: number, potions: boolean): PlaytestSubject {
  let tick = 0;
  let hp = 3;
  let drunk = 0;
  return {
    advance(dt, frames) {
      expect(dt).toBeCloseTo(1 / 60);
      expect(frames).toEqual([]);
      tick++;
      if (tick % hurtEvery === 0) hp--;
      if (potions && hp === 1 && drunk < seed) {
        hp = 3;
        drunk++;
      }
    },
    snapshot: () => ({
      hp,
      floor: 1 + Math.floor(tick / 120),
      kills: Math.floor(tick / 60),
      coins: seed,
      potions: drunk,
      result: hp <= 0 ? 'lost' : null,
    }),
    deathCause: () => `blow ${tick}`,
    stats: () => ({ reactionMs: 250 }),
  };
}

describe('playtest run driver', () => {
  it("plays a seeded run through the game's advance and reports how it ended", async () => {
    const report = await playRun((seed) => toyGame(seed, 100, false), { seed: 2, label: 'off' });
    expect(report).toEqual({
      seed: 2,
      label: 'off',
      result: 'lost',
      floor: 3,
      kills: 5,
      coins: 2,
      seconds: 5,
      deathCause: 'blow 300',
      potions: 0,
      stats: { reactionMs: 250 },
    });
  });

  it('stops at a floor for a smoke run, and times out a run that never ends', async () => {
    const smoke = await playRun((seed) => toyGame(seed, 1e9, false), { seed: 1, label: 'on', stopAtFloor: 2 });
    expect(smoke).toMatchObject({ result: 'timeout', floor: 2, seconds: 2, deathCause: null });
    const long = await playRun(async (seed) => toyGame(seed, 1e9, false), { seed: 1, label: 'on', maxSeconds: 10 });
    expect(long).toMatchObject({ result: 'timeout', seconds: 10 });
  });

  it('compares runs with a policy on against the baseline', async () => {
    const reports: RunReport[] = [];
    for (const seed of [1, 2])
      for (const potions of [true, false])
        reports.push(await playRun((s) => toyGame(s, 100, potions), { seed, label: potions ? 'on' : 'off' }));
    const comparison = compareRuns(reports);
    expect(comparison.on).toMatchObject({ runs: 2, deaths: 2, potions: 3 });
    expect(comparison.off).toMatchObject({ runs: 2, deaths: 2, potions: 0, meanSeconds: 5 });
    expect(comparison.delta.meanSeconds).toBeGreaterThan(0);
    const table = formatComparison(comparison);
    expect(table).toContain('| mean seconds | 10.5 | 5 | +5.5 |');
    expect(table).toContain('| deaths by | blow 500 1, blow 700 1 | blow 300 2 |  |');
  });
});
