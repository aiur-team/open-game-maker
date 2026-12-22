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

/* Editor v2 asks a running game where the placed things are (#3015). */
it('has the game say where placed things are, and never in a frame that cannot', () => {
  const heard = vi.fn();
  const stop = vi.fn();
  const on = vi.fn((_type: string, listen: (payload: object) => void) => {
    listen({ things: [{ id: 'one', x: 0.5, y: 0.25 }] });
    return stop;
  });
  const track = vi.fn(() => true);
  const controls = frameControls({ track, on: on as never });
  expect(controls.trackThings?.(['one'])).toBe(true);
  expect(track).toHaveBeenCalledWith(['one']);
  expect(controls.onThings?.(heard)).toBe(stop);
  expect(on).toHaveBeenCalledWith('editor.screen', expect.any(Function));
  expect(heard).toHaveBeenCalledWith([{ id: 'one', x: 0.5, y: 0.25 }]);

  const still = frameControls({});
  expect(still.trackThings?.(['one'])).toBe(false);
  expect(still.onThings?.(heard)).toEqual(expect.any(Function));
});
