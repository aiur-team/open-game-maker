import type { HostBridge } from './bridge.js';
import type { GameFrameOptions } from './frame.js';
import type { GamepadPoller } from './gamepad.js';
import { matchProfile } from './input-profile.js';
import type { TouchOverlay } from './overlay.js';
import { guardReplacedTaps } from './overlay-tap-guard.js';
import type { TextEntryViewOptions } from './text-entry-view.js';

export function wireInput(bridge: HostBridge, overlay: TouchOverlay, onRawKey: GameFrameOptions['onRawKey']): void {
  const heldKeys = new Set<string>();
  bridge.on('input.rawKey', ({ code, down }) => {
    if (down && !heldKeys.has(code)) overlay.noteKeyboardInput();
    if (down) heldKeys.add(code);
    else heldKeys.delete(code);
    onRawKey?.(code, down);
  });
  bridge.on('input.modality', ({ kind }) =>
    kind === 'touch' ? overlay.noteTouchInput() : overlay.noteKeyboardInput(),
  );
}

/** What the games host's script in the frame reports (services/games-host/src/frame-observer.ts). */
export function observedInput(
  event: MessageEvent,
  overlay: TouchOverlay,
  onRawKey: GameFrameOptions['onRawKey'],
): boolean {
  if (typeof event.data !== 'object' || event.data === null) return false;
  if (event.data.type === 'ogm.frame.touch.v1') overlay.noteTouchInput();
  else if (event.data.type === 'ogm.frame.other.v1' && event.data.mouse === true) overlay.noteMouseInput();
  else if (event.data.type === 'ogm.frame.other.v1') overlay.noteKeyboardInput();
  else if (event.data.type === 'ogm.frame.escape.v1') onRawKey?.('Escape', event.data.down === true);
  else return false;
  return true;
}

/** How a text entry opens: the pad's own confirm button, and letters only for somebody on a controller (#3833). */
export function textEntryOptions(
  { inputProfile, tier }: GameFrameOptions,
  overlay: TouchOverlay,
  gamepads: GamepadPoller,
): TextEntryViewOptions {
  const mini = tier === 'mini';
  const profile = inputProfile ?? matchProfile(gamepads.primaryPadId() ?? '');
  return {
    confirm: profile?.confirm ?? (mini ? 'east' : 'south'),
    gamepads,
    input: mini ? 'gamepad' : overlay.modality.getSnapshot(),
    onKeyboard: () => overlay.noteKeyboardInput(),
  };
}

/** The layer the touch controls live in; the tap guard listens first, so a dropped tap reaches none of them (#4927). */
export function touchLayer(): HTMLDivElement {
  const layer = document.createElement('div');
  guardReplacedTaps(layer);
  return layer;
}
