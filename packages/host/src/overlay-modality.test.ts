import { afterEach, expect, it, vi } from 'vitest';

import { OverlayModality } from './overlay-modality.js';
import { TouchOverlay } from './overlay.js';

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

/* The app re-sends gamepad presses as keydowns marked ogmGamepad; the Controls menu must still show pad glyphs. */
it('counts app-relayed gamepad keydowns as gamepad input and real keys as keyboard', () => {
  const overlay = new TouchOverlay({
    layer: document.createElement('div'),
    playerIndex: 0,
    onFrame: vi.fn(),
    touch: 'stick',
    coarsePointer: () => true,
    inputs: { actions: { jump: 'button' } },
  });
  const relayed = new KeyboardEvent('keydown', { code: 'Enter' });
  Object.defineProperty(relayed, 'ogmGamepad', { value: true });
  window.dispatchEvent(relayed);
  expect(overlay.modality.getSnapshot()).toBe('gamepad');
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
  expect(overlay.modality.getSnapshot()).toBe('keyboard');
  overlay.dispose();
});

/* A browser may fire a timer a moment early. The buttons came back only with the next touch then. */
it('ends the pause after a key even when its timer fires early', () => {
  vi.useFakeTimers();
  let clock = 0;
  const modality = new OverlayModality(
    () => clock,
    () => true,
    vi.fn(),
    vi.fn(),
  );
  modality.noteOther(clock);
  expect(modality.hidden()).toBe(true);
  clock = 1_999.9;
  vi.advanceTimersByTime(2_000);
  expect(modality.hidden()).toBe(false);
  modality.dispose();
});
