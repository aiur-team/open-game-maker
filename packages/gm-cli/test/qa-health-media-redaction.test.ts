import { expect, it } from 'vitest';

import { healthResource, redactHealthText } from '../src/qa-health-check.js';

it('redacts card media grants in resource URLs and relative console paths', () => {
  const path = '/m/game/build/bearer-token/media/trailer-landscape.mp4';
  const redacted = '/m/game/build/<redacted>/media/trailer-landscape.mp4';

  expect(redactHealthText(`failure ${path}`)).toBe(`failure ${redacted}`);
  expect(healthResource(`https://games.example${path}?query=secret`)).toBe(`https://games.example${redacted}`);
});
