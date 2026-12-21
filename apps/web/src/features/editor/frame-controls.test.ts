import { expect, it, vi } from 'vitest';

import { frameControls } from './frame-controls';

/* The Controls menu reads the device from here; a frame without the host overlay must leave it to the fallback. */
it('exposes the overlay input device and pad profile only when the frame has both', () => {
  const profile = vi.fn();
  const modality = { getSnapshot: () => 'gamepad' as const, subscribe: () => () => true };
  const controls = frameControls({ overlay: { focusPointer: () => false, modality } as never, inputProfile: profile });
  expect(controls.controlInput?.getSnapshot()).toBe('gamepad');
  expect(controls.controlInput?.profile).toBe(profile);
  expect(frameControls({ overlay: { focusPointer: () => false } }).controlInput).toBeUndefined();
});

it('focuses the game frame when the overlay has no pointer to focus', () => {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  const focus = vi.spyOn(iframe, 'focus');
  frameControls({ iframe, overlay: { focusPointer: () => false } }).focusGame?.();
  expect(focus).toHaveBeenCalled();
  iframe.remove();
});
