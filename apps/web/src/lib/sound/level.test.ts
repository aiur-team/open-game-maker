import { expect, it } from 'vitest';

import { buildGainDb } from './level';

/* The song that sounds best has to be the best song, not the loudest file. */
it.each([
  ['a loud song goes down', 'music', { lufs: -8.9, peak: -0.1 }, -7.1],
  ['a quiet song goes up', 'music', { lufs: -25.8, peak: -12.1 }, 9.8],
  ['a quiet song with loud peaks goes up until more would clip', 'music', { lufs: -25.8, peak: -3 }, 1.5],
  ['a song without a measured loudness goes by its peak', 'music', { lufs: null, peak: -4 }, 2.5],
  ['an effect goes by its peak, the only level most have', 'sfx', { peak: -3.8 }, 2.3],
  ['an effect goes by its peak also when its loudness is known', 'sfx', { lufs: -30, peak: -3.8 }, 2.3],
  ['a nearly silent effect goes up no further than in the build', 'sfx', { peak: -40 }, 24],
  ['a file nobody measured stays as it is', 'music', undefined, 0],
] as const)('%s', (_, kind, sound, decibels) => {
  expect(buildGainDb(kind, sound)).toBeCloseTo(decibels);
});
