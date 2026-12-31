import { describe, expect, it } from 'vitest';

import { advanceTime, loadCardModule, type Steppable } from './test-support.js';

type Tier = 'light' | 'medium' | 'heavy' | 'finisher';
type Feedback = Steppable & {
  state: { trauma: number; hitStopMs: number; flashMs: number; pushMs: number };
  reduceMotion: boolean;
  readonly frozen: boolean;
  trigger(tier: Tier): void;
};

async function feedback(intensity = 0.5): Promise<Feedback> {
  const card = (await loadCardModule(import.meta.url)) as {
    HitFeedback: new (feel: Record<string, number>) => Feedback;
    chooseFeedbackFeel: (intensity: number) => Record<string, number>;
  };
  return new card.HitFeedback(card.chooseFeedbackFeel(intensity));
}

async function stopFor(tier: Tier, intensity = 0.5): Promise<number> {
  const effects = await feedback(intensity);
  effects.trigger(tier);
  return effects.state.hitStopMs;
}

describe('hit feedback tiers card', () => {
  it('returns every channel to rest within one second, so juice never becomes the resting state', async () => {
    const effects = await feedback();
    effects.trigger('finisher');
    advanceTime(effects, 1000);
    expect(effects.state).toEqual({ trauma: 0, hitStopMs: 0, flashMs: 0, pushMs: 0 });
    expect(effects.frozen).toBe(false);
  });

  it('keeps tiers distinct in whole frames: light about 2, medium 4, heavy 6, finisher 12, never above 20', async () => {
    const frame = 1000 / 60;
    const light = await stopFor('light', 0);
    const heavy = await stopFor('heavy', 0);
    expect(Math.round(light / frame)).toBe(2);
    expect(Math.round(heavy / frame)).toBe(6);
    expect(await stopFor('medium')).toBeGreaterThan(await stopFor('light'));
    expect(await stopFor('finisher', 1)).toBeLessThanOrEqual(20 * (1000 / 60));
    expect(Math.round((await stopFor('medium', 0)) / frame)).toBe(4);
    expect(Math.round((await stopFor('finisher', 0)) / frame)).toBe(12);
  });

  it('holds the longer stop when hits overlap instead of adding them, so multi-hits cannot freeze the game', async () => {
    const effects = await feedback();
    effects.trigger('heavy');
    const heavy = effects.state.hitStopMs;
    effects.trigger('light');
    effects.trigger('light');
    expect(effects.state.hitStopMs).toBe(heavy);
  });

  it('drops camera motion under reduce motion but keeps the timing channels', async () => {
    const effects = await feedback();
    effects.reduceMotion = true;
    effects.trigger('finisher');
    expect(effects.state.trauma).toBe(0);
    expect(effects.state.pushMs).toBe(0);
    expect(effects.state.hitStopMs).toBeGreaterThan(0);
    expect(effects.state.flashMs).toBeGreaterThan(0);
  });

  it('adds the trauma of overlapping hits up to 1, as the SDK camera does', async () => {
    const effects = await feedback();
    effects.trigger('light');
    const one = effects.state.trauma;
    effects.trigger('light');
    expect(effects.state.trauma).toBeCloseTo(one * 2);
    for (let hit = 0; hit < 10; hit += 1) effects.trigger('heavy');
    expect(effects.state.trauma).toBe(1);
  });
});
