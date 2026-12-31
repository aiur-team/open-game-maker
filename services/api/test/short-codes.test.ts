import { isFitShortCode } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { newShortCode } from '../src/short-codes/codes.js';

it('draws codes that read as no word', () => {
  const codes = Array.from({ length: 2_000 }, () => newShortCode(() => false));
  expect(codes.every(isFitShortCode)).toBe(true);
  expect(new Set(codes).size).toBeGreaterThan(1_990);
});

it('draws again for a code that is taken, and gives up when every one is', () => {
  const draws = ['12bc34', '12bc34', '56df78'];
  expect(
    newShortCode(
      (code) => code === '12bc34',
      () => draws.shift()!,
    ),
  ).toBe('56df78');
  expect(() => newShortCode(() => true)).toThrow('short_codes_unavailable');
});
