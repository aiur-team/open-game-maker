import { expect, it, vi } from 'vitest';
import { measureScopedConcurrentFrames } from '../src/qa-concurrent-frame-control.js';

it('does not start a second browser when the health matrix requires serialization', async () => {
  const verify = {
    acquireSlot: vi.fn().mockRejectedValue(new Error('a second browser was requested')),
    launch: vi.fn(),
    launchWebkit: vi.fn(),
  };
  const result = await measureScopedConcurrentFrames(
    verify as unknown as Pick<typeof import('@ogm/gm-verify'), 'acquireSlot' | 'launch' | 'launchWebkit'>,
    { device: 'iphone', software: true, singleBrowser: true },
    vi.fn(),
  );
  expect(result).toEqual({ state: 'setup-unavailable' });
  expect(verify.acquireSlot).not.toHaveBeenCalled();
  expect(verify.launchWebkit).not.toHaveBeenCalled();
});
