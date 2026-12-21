import { describe, expect, it } from 'vitest';

import { InputTiming } from './input-timing.js';

const STEP = 1000 / 60;
const asked = (ticks: number, lag?: number) => ({
  epoch: 'epoch-1',
  seat: 1,
  delay: 3,
  ...(lag === undefined ? {} : { lag }),
  needs: [{ seat: 0, ticks }],
});

describe('input timing', () => {
  it('uses the delay the other seat says this input needs, and gives it back one tick at a time', () => {
    const timing = new InputTiming(3);
    timing.told(1, asked(9), 0);
    expect(timing.step(1, 0, () => true)).toMatchObject({ delay: 9 });

    timing.told(1, asked(5), 0);
    for (let at = 1; at <= 3; at += 1) timing.step(1 + at, at * 1_000, () => true);
    expect(timing.delayTicks).toBe(6);
    timing.step(9, 9_000, () => false);
    expect(timing.delayTicks).toBe(6);
  });

  it('never goes below the delay the game chose, nor past the longest one', () => {
    const timing = new InputTiming(3);
    timing.told(1, asked(0), 0);
    timing.step(1, 0, () => true);
    expect(timing.delayTicks).toBe(3);
    timing.told(1, asked(400), 0);
    timing.step(2, 1_000, () => true);
    expect(timing.delayTicks).toBe(30);
  });

  it('tells a seat how much longer its late input needed, but not after an interruption', () => {
    const timing = new InputTiming(3);
    timing.told(1, asked(3), 0);
    timing.arrived(1, 10, 1_000, 11, undefined);
    timing.arrived(1, 12, 1_000 + 3.5 * STEP, 11, 1_000);
    expect(timing.step(11, 1_100, () => true)?.needs).toEqual([{ seat: 1, ticks: 7 }]);

    timing.arrived(1, 14, 9_000, 13, 2_000);
    expect(timing.step(13, 9_000, () => true)?.needs).toEqual([{ seat: 1, ticks: 2 }]);
  });

  it('does not take a seat whose input it has not seen yet for a late one', () => {
    const timing = new InputTiming(3);
    timing.told(1, asked(0), 0);
    expect(timing.step(3, 0, () => true)?.needs).toEqual([{ seat: 1, ticks: 0 }]);
  });

  it('forgets what a seat asked for once it has left', () => {
    const timing = new InputTiming(3);
    timing.told(1, asked(20), 0);
    timing.step(1, 0, () => true);
    timing.keep([]);
    for (let at = 1; at <= 17; at += 1) timing.step(1 + at, at * 1_000, () => true);
    expect(timing.delayTicks).toBe(3);
  });

  it('runs faster only while it is behind the seat that is furthest ahead', () => {
    const timing = new InputTiming(3);
    timing.roomTick(0, 0);
    timing.told(1, asked(3, 10), 0);
    timing.step(1, 20 * STEP, () => true);
    expect(timing.pace).toBeGreaterThan(1);
    // Both equally far behind the room, as after a phone that froze: there is no one to catch up with.
    timing.told(1, asked(3, 19), 0);
    expect(timing.pace).toBe(1);
    timing.step(19, 20 * STEP, () => true);
    expect(timing.pace).toBe(1);
  });
});
