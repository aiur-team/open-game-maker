import type { ActionFrame } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { advanceTime, loadCardModule, type Steppable } from './test-support.js';

const FRAME = 1000 / 60;
const FEEL = { runSpeedPx: 90, accelFrames: 6, stopFrames: 4, turnBoost: 2, airControl: 0.5 };
const frame = (x: number): ActionFrame => ({
  playerIndex: 0,
  tick: 0,
  source: 'keyboard',
  actions: { move: { x, y: 0 } },
});
type Runner = Steppable & { body: { vx: number }; input(frame: ActionFrame, grounded: boolean): void };

async function runner(): Promise<Runner> {
  const card = (await loadCardModule(import.meta.url)) as { RunController: new (feel: typeof FEEL) => Runner };
  return new card.RunController(FEEL);
}

describe('run acceleration and turning card', () => {
  it('reaches top speed in exactly the tuned frames, so "snappy" is a number not an adjective', async () => {
    const unit = await runner();
    unit.input(frame(1), true);
    advanceTime(unit, 5 * FRAME);
    expect(unit.body.vx).toBeLessThan(90);
    advanceTime(unit, FRAME);
    expect(unit.body.vx).toBeCloseTo(90);
  });

  it('stops within the stop frames on release', async () => {
    const unit = await runner();
    unit.input(frame(1), true);
    advanceTime(unit, 10 * FRAME);
    unit.input(frame(0), true);
    advanceTime(unit, 4 * FRAME);
    expect(unit.body.vx).toBe(0);
  });

  it('turns faster than it starts, so reversing never slides past the input', async () => {
    const unit = await runner();
    unit.input(frame(1), true);
    advanceTime(unit, 10 * FRAME);
    unit.input(frame(-1), true);
    advanceTime(unit, 3 * FRAME);
    expect(unit.body.vx).toBeLessThanOrEqual(0);
  });

  it('steers less in the air', async () => {
    const ground = await runner();
    const air = await runner();
    ground.input(frame(1), true);
    air.input(frame(1), false);
    advanceTime(ground, 2 * FRAME);
    advanceTime(air, 2 * FRAME);
    expect(air.body.vx).toBeCloseTo(ground.body.vx / 2);
  });
});
