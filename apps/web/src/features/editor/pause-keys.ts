import type { GamepadSystemInput } from '@gm/host';

import { isTyping, openModals } from '../../lib/input/focus-dom';
import { dispatchGamepadEscape, menuHandledStart, registerGamepadStartOwner } from '../../lib/input/gamepad';

/** A held key repeats sooner than this, so a later keydown is a new press even if the keyup in between got lost. */
const REPEATS_WITHIN_MS = 1_000;

/**
 * A playing game owns Start and Escape: they open its pause menu. The app never sees a key pressed inside the game, so
 * the SDK and the games host's script in its frame report Escape (#3774), the SDK also while the key is held. The press
 * that closes the menu hands the game the keyboard, and must not open the menu again: one press counts once, wherever
 * it began.
 */
export function ownPauseKeys(plays: () => boolean, ready: () => boolean, openMenu: () => void) {
  let downAt = -Infinity;
  const isNewPress = (down: boolean) => {
    const isNew = down && performance.now() - downAt > REPEATS_WITHIN_MS;
    downAt = down ? performance.now() : -Infinity;
    return isNew;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || 'ogmGamepad' in event) return;
    const isNew = isNewPress(event.type === 'keydown') && !event.repeat && !event.defaultPrevented;
    // The player hasn't clicked the game yet, or used a button over it.
    if (isNew && !isTyping(event) && openModals().length === 0 && plays() && ready()) openMenu();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  const stopStart = registerGamepadStartOwner(plays);
  return {
    onRawKey: (code: string, down: boolean) => {
      if (code === 'Escape' && isNewPress(down) && plays()) openMenu();
    },
    onStart: ({ button, deviceIndex }: GamepadSystemInput) => {
      // The app can consume Start before a route change gives this frame control.
      if (!plays() || (button === 'start' && menuHandledStart(deviceIndex))) return;
      if (!dispatchGamepadEscape()) openMenu();
    },
    stop: () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      stopStart();
    },
  };
}

type Lifecycle = 'lifecycle.pause' | 'lifecycle.resume';

/** Sends the game its pauses and resumes, and tells whoever listens (the frame timer stops while paused). */
export function pauseSignal(send: (type: Lifecycle) => void) {
  const listeners = new Set<(paused: boolean) => void>();
  return {
    send(type: Lifecycle) {
      send(type);
      for (const listener of listeners) listener(type === 'lifecycle.pause');
    },
    on(listener: (paused: boolean) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
