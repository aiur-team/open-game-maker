import { describe, expect, it } from 'vitest';

import { ASK_AGAIN_AFTER_MS, InputWait, MAX_ADAPTIVE_DELAY_TICKS } from './input-wait.js';

describe('input wait', () => {
  it('lengthens the delay by a few ticks per wait and never past the limit', () => {
    const wait = new InputWait(3);
    for (let frame = 0; frame < 60; frame += 1) wait.blocked(frame * 16);
    expect(wait.delayTicks).toBe(9);
    expect(wait.waits).toBe(1);

    for (let stall = 1; stall < 20; stall += 1) {
      wait.stepped(() => false);
      for (let frame = 0; frame < 10; frame += 1) wait.blocked(stall * 1_000 + frame);
    }
    expect(wait.delayTicks).toBe(MAX_ADAPTIVE_DELAY_TICKS);
  });

  it('asks for an input again only once it is overdue', () => {
    const wait = new InputWait(3);
    expect(wait.blocked(1_000)).toBe(false);
    expect(wait.blocked(1_000 + ASK_AGAIN_AFTER_MS)).toBe(true);
    wait.stepped(() => false);
    expect(wait.blocked(9_000)).toBe(false);
  });

  it('gives the delay back on a smooth link, and only when a tick can be spared', () => {
    const wait = new InputWait(3);
    wait.blocked(0);
    for (let tick = 0; tick < 500; tick += 1) wait.stepped(() => false);
    expect(wait.delayTicks).toBe(4);
    for (let tick = 0; tick < 500; tick += 1) wait.stepped(() => true);
    expect(wait.delayTicks).toBe(3);
  });
});
