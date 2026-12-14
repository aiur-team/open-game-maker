import { expect, it } from 'vitest';
import { compareVersion } from '../../../scripts/assets/version-watch/compare.js';

it('compares versions numerically and refuses ambiguous labels', () => {
  expect(compareVersion('3.7.0', '3.8.0')).toBe(1);
  expect(compareVersion('v7', 'v8')).toBe(1);
  expect(compareVersion('1.10', '1.9')).toBe(-1);
  expect(compareVersion('1.0', '1.0.0')).toBe(0);
  expect(compareVersion('ue-5.4', '8')).toBeNull();
  expect(compareVersion(null, '8')).toBeNull();
  expect(compareVersion('2026-11-01', '8')).toBeNull();
});
