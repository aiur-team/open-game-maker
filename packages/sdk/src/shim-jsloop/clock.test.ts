import { describe, expect, it, vi } from 'vitest';

import { createJsLoopClock } from './clock.js';

function fixture() {
  let wall = 0;
  let next = 0;
  const events = new Map<number, FrameRequestCallback>();
  const report = vi.fn();
  const clock = createJsLoopClock({
    now: () => wall,
    request(callback) {
      events.set(++next, callback);
      return next;
    },
    cancel: (id) => {
      events.delete(id);
    },
    report,
  });
  function advance(time: number) {
    wall += time;
    const pending = [...events.values()];
    events.clear();
    for (const callback of pending) callback(wall);
  }
  return { clock, events, advance, report, wall: () => wall };
}

describe('JS-loop virtual game time', () => {
  it('advances a pending timeout at game 300 ms across a five-second host pause', () => {
    const { clock, advance, wall, events } = fixture();
    const calls: Array<[string, number]> = [];
    const loop = (time: number) => {
      calls.push(['frame', time]);
      clock.requestAnimationFrame(loop);
    };
    clock.requestAnimationFrame(loop);
    clock.setInterval(() => calls.push(['interval', clock.now()]), 50);
    advance(1000);
    expect(calls).toEqual([]);
    clock.setPaused(false);
    advance(100);
    expect(clock.now()).toBe(100);
    clock.setTimeout(() => calls.push(['timeout', clock.now()]), 200);
    clock.setPaused(true);
    expect(events.size).toBe(0);
    advance(5000);
    expect(wall()).toBe(6100);
    expect(calls).toEqual([
      ['interval', 100],
      ['frame', 100],
    ]);
    clock.setPaused(false);
    advance(16);
    expect(calls.at(-1)).toEqual(['frame', 116]);
    advance(183);
    expect(calls.filter(([kind]) => kind === 'timeout')).toEqual([]);
    advance(1);
    expect(calls.filter(([kind]) => kind === 'timeout')).toEqual([['timeout', 300]]);
    expect(calls.filter(([kind]) => kind === 'interval')).toEqual([
      ['interval', 100],
      ['interval', 299],
    ]);
  });

  it('bounds timer and frame work and defers callbacks created while dispatching', () => {
    const { clock, advance, report } = fixture();
    const calls = vi.fn();
    clock.setPaused(false);
    clock.setTimeout(() => {
      throw new Error('engine callback error');
    });
    const interval = clock.setInterval(() => clock.clearTimer(interval));
    for (let i = 0; i < 200; i++) clock.setTimeout(calls);
    clock.requestAnimationFrame(() => clock.requestAnimationFrame(calls));
    advance(10_000);
    expect(calls).toHaveBeenCalledTimes(126);
    expect(report).toHaveBeenCalledExactlyOnceWith(new Error('engine callback error'));
    advance(1);
    expect(calls).toHaveBeenCalledTimes(201);
    for (let i = 0; i < 2048; i++) clock.requestAnimationFrame(calls);
    expect(() => clock.setTimeout(calls)).toThrow('callback budget');
    clock.dispose();
    advance(50);
    expect(calls).toHaveBeenCalledTimes(201);
    expect(() => clock.requestAnimationFrame(calls)).toThrow('disposed');
  });

  it('does not run a queued draw after a callback pauses the engine', () => {
    const { clock, advance } = fixture();
    const draw = vi.fn();
    clock.setPaused(false);
    clock.setTimeout(() => clock.setPaused(true), 10);
    clock.requestAnimationFrame(draw);
    advance(10);
    advance(100);
    expect(draw).not.toHaveBeenCalled();
    clock.setPaused(false);
    advance(16);
    expect(draw).toHaveBeenCalledExactlyOnceWith(26);
  });
});
