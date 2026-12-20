import type { ActionFrame } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { FixedClock, STEP_MS } from './clock.js';

const frame: ActionFrame = {
  playerIndex: 0,
  tick: 0,
  source: 'keyboard',
  actions: { go: true },
};

describe('FixedClock', () => {
  it('accumulates fractional frames without drift', () => {
    const onStep = vi.fn();
    const clock = new FixedClock(onStep);

    expect(clock.advance(16)).toBe(0);
    expect(clock.advance(16)).toBe(1);
    expect(clock.advance(16)).toBe(1);

    expect(clock.tick).toBe(2);
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep).toHaveBeenLastCalledWith(1 / 60, []);
  });

  it('runs exactly sixty steps per second', () => {
    const clock = new FixedClock();

    expect(clock.advance(1000)).toBe(60);
    expect(clock.tick).toBe(60);
  });

  it('halts within the step that pauses it', () => {
    let pauseOnStep = true;
    const clock = new FixedClock(() => {
      if (!pauseOnStep) return;
      pauseOnStep = false;
      clock.pause();
    });

    expect(clock.advance(1000)).toBe(1);
    expect(clock.tick).toBe(1);
    expect(clock.advance(1000)).toBe(0);

    clock.resume();
    expect(clock.advance(17)).toBe(1);
    expect(clock.tick).toBe(2);
  });

  it('consumes injected frames on exactly the next step', () => {
    const onStep = vi.fn();
    const clock = new FixedClock(onStep);
    clock.inject(frame);

    clock.advance(34);

    expect(onStep).toHaveBeenNthCalledWith(1, 1 / 60, [frame]);
    expect(onStep).toHaveBeenNthCalledWith(2, 1 / 60, []);
  });

  it('reports how far it is into the next step as alpha', () => {
    const clock = new FixedClock();

    clock.advance(STEP_MS * 1.25);
    expect(clock.alpha).toBeCloseTo(0.25);
    clock.advance(STEP_MS * 0.5);
    expect(clock.alpha).toBeCloseTo(0.75);
  });

  it('rejects invalid durations', () => {
    const clock = new FixedClock();

    expect(() => clock.advance(-1)).toThrow(RangeError);
    expect(() => clock.advance(Number.NaN)).toThrow(RangeError);
  });

  it('holds at a refused step and does not race to catch up once it may run again', () => {
    const steps: number[] = [];
    const clock = new FixedClock(() => steps.push(clock.tick));
    clock.stepGate = (tick) => tick <= 2;

    clock.advance(STEP_MS * 10);
    expect(clock.tick).toBe(2);
    clock.stepGate = undefined;
    clock.advance(STEP_MS);
    expect(steps).toEqual([1, 2, 3, 4]);
  });

  it.each([
    { by: 'a step', arrive: (clock: FixedClock) => clock.advance(STEP_MS * 5) },
    { by: 'a reset', arrive: (clock: FixedClock) => clock.reset(5) },
  ])('says when $by brings it to a tick', ({ arrive }) => {
    const clock = new FixedClock();
    const reached = vi.fn(() => cancel());
    const cancel = clock.onReach(5, reached);
    clock.advance(STEP_MS * 4);
    expect(reached).not.toHaveBeenCalled();
    clock.reset(0);
    arrive(clock);
    arrive(clock);
    expect(reached).toHaveBeenCalledTimes(1);
  });
});
