import { expect, it, vi } from 'vitest';

import { observedInput } from './frame-input.js';
import type { TouchOverlay } from './overlay.js';

/* The games host's script reports an Escape that neither the SDK nor the game saw (#3774). */
it('hands the app an Escape from the frame as the raw key it is', () => {
  const onRawKey = vi.fn();
  const overlay = { noteTouchInput: vi.fn(), noteKeyboardInput: vi.fn() } as unknown as TouchOverlay;
  const report = (data: unknown) => observedInput({ data } as MessageEvent, overlay, onRawKey);
  expect(report({ type: 'ogm.frame.escape.v1', down: true })).toBe(true);
  expect(report({ type: 'ogm.frame.escape.v1', down: false })).toBe(true);
  expect(onRawKey.mock.calls).toEqual([
    ['Escape', true],
    ['Escape', false],
  ]);
  expect(report({ type: 'ogm.frame.ready.v2' })).toBe(false);
  expect(report('ogm.frame.escape.v1')).toBe(false);
  expect(onRawKey).toHaveBeenCalledTimes(2);
});
