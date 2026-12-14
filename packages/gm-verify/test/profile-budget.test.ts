import { PROFILES } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { profileBudgetResults } from '../src/profile/budget.js';

it('warns at the provisional profile budgets and fails at 1.25 times the budgets', () => {
  const config = { profile: 'mini' as const, declaredLimits: {} };
  const bundle = PROFILES.mini.budgets.bundle!;
  const peak = PROFILES.mini.budgets.peak!;
  const decodedAudio = PROFILES.mini.budgets.decodedAudio!;

  expect(profileBudgetResults(config, { bundle: bundle - 1 })).toEqual({ errors: [], warnings: [] });
  expect(profileBudgetResults(config, { bundle, peak, decodedAudio: decodedAudio * 1.25 - 1 })).toMatchObject({
    errors: [],
    warnings: [
      expect.stringContaining('bundle'),
      expect.stringContaining('working set'),
      expect.stringContaining('audio'),
    ],
  });
  expect(
    profileBudgetResults(config, { bundle: bundle * 1.25, peak: peak * 1.25, decodedAudio: decodedAudio * 1.25 }),
  ).toMatchObject({
    errors: [
      expect.stringContaining('bundle'),
      expect.stringContaining('working set'),
      expect.stringContaining('audio'),
    ],
    warnings: [],
  });
});

it('holds the game to its own stricter limits, including zero decoded audio', () => {
  const config = { profile: 'mini' as const, declaredLimits: { bundle: 1_000, decodedAudio: 0 } };
  expect(profileBudgetResults(config, { bundle: 1_000, decodedAudio: 0 })).toEqual({
    errors: [],
    warnings: ['bundle is 1000 bytes (budget 1000 bytes)'],
  });
  expect(profileBudgetResults(config, { bundle: 1_001, decodedAudio: 1 })).toEqual({
    errors: ['bundle is 1001 bytes (limit 1000 bytes)', 'peak decoded audio is 1 bytes (limit 0 bytes)'],
    warnings: [],
  });
});
