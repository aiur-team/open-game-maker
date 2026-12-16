import type { HostBridge } from './bridge.js';
import type { GameFrameOptions } from './frame.js';
import type { TouchOverlay } from './overlay.js';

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

export function observedInput(event: MessageEvent, overlay: TouchOverlay): boolean {
  if (typeof event.data !== 'object' || event.data === null) return false;
  if (event.data.type === 'ogm.frame.touch.v1') overlay.noteTouchInput();
  else if (event.data.type === 'ogm.frame.other.v1') overlay.noteKeyboardInput();
  else return false;
  return true;
}
