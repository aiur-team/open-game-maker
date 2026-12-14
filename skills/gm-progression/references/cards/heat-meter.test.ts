import { describe, expect, it } from 'vitest';

import { advanceTime, loadCardModule, type Steppable } from './test-support.js';

type Meter = Steppable & {
  state: { heat: number };
  canAct(): boolean;
  empowered(): boolean;
  act(cost: number): boolean;
};

async function meter(): Promise<{ make: () => Meter; feel: Record<string, number> }> {
  const card = (await loadCardModule(import.meta.url)) as {
    HeatMeter: new (feel: Record<string, number>) => Meter;
    chooseHeatFeel: (harshness: number) => Record<string, number>;
  };
  const feel = card.chooseHeatFeel(0.5);
  return { make: () => new card.HeatMeter(feel), feel };
}

describe('heat meter card', () => {
  it('empowers actions in the danger zone, below overheat', async () => {
    const { make } = await meter();
    const heat = make();
    heat.act(0.3);
    expect(heat.empowered()).toBe(false);
    heat.act(0.4);
    expect(heat.empowered()).toBe(true);
  });

  it('refuses actions while overheated and gives them back with the meter empty', async () => {
    const { make, feel } = await meter();
    const heat = make();
    for (let shot = 0; shot < 10; shot += 1) heat.act(0.2);
    expect(heat.act(0.2)).toBe(false);
    advanceTime(heat, feel.lockMs! + 20);
    expect(heat.canAct()).toBe(true);
    expect(heat.state.heat).toBe(0);
  });

  it('cools only after a pause, so steady use keeps the meter climbing', async () => {
    const { make, feel } = await meter();
    const heat = make();
    heat.act(0.3);
    advanceTime(heat, feel.decayDelayMs! / 2);
    expect(heat.state.heat).toBeCloseTo(0.3);
    advanceTime(heat, feel.decayDelayMs! + 5_000);
    expect(heat.state.heat).toBeLessThan(0.3);
  });
});
