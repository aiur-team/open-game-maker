import { expect, it } from 'vitest';
import { createFrameMeter } from './metrics.js';

it('includes a stalled frame in actual elapsed time and FPS', () => {
  const meter = createFrameMeter();
  meter.record(100, 2);
  meter.record(116, 3);
  meter.record(216, 7);
  expect(meter.stats()).toEqual({ fps: 2000 / 116, frameMs: 58, updateMs: 5, elapsed: 116 });
  meter.reset();
  meter.record(232, 2);
  expect(meter.stats().frameMs).toBe(16);
});
