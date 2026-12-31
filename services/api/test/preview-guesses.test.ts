import { expect, it } from 'vitest';

import { createPreviewGuesses } from '../src/link-preview/preview.js';

it('stops an address after ten wrong codes, and everybody after a hundred', () => {
  const guesses = createPreviewGuesses();
  for (let guess = 0; guess < 10; guess += 1) guesses.count('198.51.100.8');
  expect(guesses.spent('198.51.100.8')).toBe(true);
  expect(guesses.spent('203.0.113.9')).toBe(false);
  for (let guess = 0; guess < 90; guess += 1) guesses.count(`198.51.100.${guess + 20}`);
  expect(guesses.spent('203.0.113.9')).toBe(true);
});
