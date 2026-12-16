import type { Viewport } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { GBA_SCREEN } from '../../shim-mgba/viewport.js';
import { fitFrame } from './fit.js';

const view: Viewport = {
  w: 390,
  h: 844,
  dpr: 3,
  orientation: 'portrait',
  safe: { left: 8, right: 8, top: 47, bottom: 34 },
};

it('keeps the public GBA fit identical when whole-pixel scaling is requested', () => {
  const frame = fitFrame(view, true, GBA_SCREEN, undefined, { integerScale: true });
  expect(frame.width).toBe(320);
  expect(frame.height).toBeCloseTo(640 / 3);
  expect(frame.left).toBe(35);
  expect(frame.top).toBeCloseTo(755 / 3);
});

it('fills the available width without rounding when integer scaling is disabled', () => {
  const frame = fitFrame(view, true, { width: 320, height: 180 });
  expect(frame.width).toBe(374);
  expect(frame.height).toBeCloseTo(210.375);
  expect(frame.left).toBe(8);
  expect(frame.top).toBeCloseTo(253.3125);
});

it('centers a height-limited free fit without device-pixel rounding', () => {
  const short = { ...view, h: 301, safe: { left: 0, right: 0, top: 0, bottom: 0 } };
  const frame = fitFrame(short, false, { width: 320, height: 300 }, undefined, { integerScale: false });
  expect(frame.width).toBeCloseTo((320 * 301) / 300);
  expect(frame.height).toBe(301);
  expect(frame.left).toBeCloseTo((390 - (320 * 301) / 300) / 2);
  expect(frame.top).toBe(0);
});
