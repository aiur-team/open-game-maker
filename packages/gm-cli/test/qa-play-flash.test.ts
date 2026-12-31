import { describe, expect, it } from 'vitest';

import { playFlashing } from './flashing-game.js';

const portrait = { width: 98, height: 211 };
const landscape = { width: 211, height: 98 };
/* Ten starts spread over the flash's cycle, so its shots land in, before and after flashes. */
const phases = Array.from({ length: 10 }, (_, run) => 5_000 + run * 137);

describe('qa play-check in a game that flashes (#4400)', () => {
  it.each([
    { name: 'portrait', ...portrait },
    { name: 'landscape', ...landscape },
  ])(
    'fails the frozen copy and passes the genuine game, 10 of 10 each, in $name',
    async ({ width, height }) => {
      const passes = { frozen: [] as number[], genuine: [] as number[] };
      for (const phase of phases) {
        const frozen = await playFlashing({ width, height, phase, moves: false });
        if (!frozen.plain.length || !frozen.release.length) passes.frozen.push(phase);
        const genuine = await playFlashing({ width, height, phase, moves: true });
        if (!genuine.plain.length && !genuine.release.length) passes.genuine.push(phase);
      }
      expect(passes).toEqual({ frozen: [], genuine: phases });
    },
    60_000,
  );

  it('says that it ignored the flashes', async () => {
    const { measured, plain } = await playFlashing({ ...portrait, phase: 5_000, moves: false });
    expect(measured).toMatchObject({ flashing: true });
    expect(plain).toEqual(['one stick did not change the frame (idle 0%, never still, input 0%, flashes ignored)']);
  });

  // The first idle shot is all white but for the HUD, so the drawn area taken from it alone left the hero out.
  it('still sees the hero when the idle baseline starts in a pure white flash', async () => {
    const white = { colour: [255, 255, 255], strength: 1 } as const;
    const { plain } = await playFlashing({ ...portrait, ...white, phase: 5_000 + 16 * 137, moves: true });
    expect(plain).toEqual([]);
  });
});
