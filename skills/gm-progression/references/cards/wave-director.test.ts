import { describe, expect, it } from 'vitest';

import { advanceTime, loadCardModule, type Steppable } from './test-support.js';

type Director = Steppable & {
  state: { phase: string; intensity: number; wave: number };
  addIntensity(amount: number): void;
  spawnAllowed(): boolean;
  waveBudget(base: number): number;
};

async function director(): Promise<{ make: () => Director }> {
  const card = (await loadCardModule(import.meta.url)) as {
    WaveDirector: new (feel: Record<string, number>) => Director;
    choosePacing: (pressure: number) => Record<string, number>;
  };
  const feel = card.choosePacing(0.5);
  return { make: () => new card.WaveDirector(feel) };
}

describe('wave director card', () => {
  it('stops spawning at the peak so the climax can resolve', async () => {
    const { make } = await director();
    const waves = make();
    waves.addIntensity(1);
    advanceTime(waves, 100);
    expect(waves.state.phase).toBe('peak');
    expect(waves.spawnAllowed()).toBe(false);
  });

  it('always reaches a breather and then a larger next wave without any Player input', async () => {
    const { make } = await director();
    const waves = make();
    waves.addIntensity(1);
    advanceTime(waves, 60_000);
    expect(waves.state.wave).toBe(2);
    expect(waves.spawnAllowed()).toBe(true);
    expect(waves.waveBudget(10)).toBeGreaterThan(10);
  });

  it('keeps building while pressure stays low, so a quiet Player is not left idle', async () => {
    const { make } = await director();
    const waves = make();
    waves.addIntensity(0.3);
    advanceTime(waves, 20_000);
    expect(waves.state.phase).toBe('build');
  });
});
