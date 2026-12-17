import { afterEach, expect, it, vi } from 'vitest';

import { OverlayModality } from './overlay-modality.js';

afterEach(() => vi.useRealTimers());

/* The Controls menu shows glyphs for this snapshot, so it must follow the device the player last used. */
it('reports the last input device and tells subscribers when it changes', () => {
  vi.useFakeTimers();
  const modality = new OverlayModality(
    () => Date.now(),
    () => true,
    vi.fn(),
    vi.fn(),
  );
  const changed = vi.fn();
  modality.subscribe(changed);
  expect(modality.getSnapshot()).toBe('touch');

  modality.noteOther(Date.now(), true, true, 'gamepad');
  expect(modality.getSnapshot()).toBe('gamepad');
  modality.noteOther(Date.now(), true, true, 'gamepad');
  modality.noteOther(Date.now());
  expect(modality.getSnapshot()).toBe('keyboard');
  modality.noteTouch();
  expect(modality.getSnapshot()).toBe('touch');
  /* A held pad repeating its state is not a new choice of device. */
  modality.noteOther(Date.now(), false, true, 'gamepad');
  expect(modality.getSnapshot()).toBe('touch');
  expect(changed).toHaveBeenCalledTimes(3);
  modality.dispose();
});

it('defaults to the keyboard on a fine pointer', () => {
  expect(new OverlayModality(Date.now, () => false, vi.fn(), vi.fn()).getSnapshot()).toBe('keyboard');
});
