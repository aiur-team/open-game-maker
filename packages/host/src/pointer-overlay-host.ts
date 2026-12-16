import type { PcPointerControls, PointerControls } from '@ogm/contracts/input';

import type { TouchOverlayOptions } from './overlay.js';
import { PointerOverlay } from './pointer-overlay.js';

export function mountPointerOverlay(
  options: TouchOverlayOptions,
  controls: PointerControls,
  set: { pc?: PcPointerControls; touchEvents?: boolean },
  context: {
    window: Window;
    coarse(): boolean;
    surface: string;
    rim: string;
    createButton(label: string): HTMLButtonElement;
    track(button: HTMLButtonElement, action: string, label: string, onDisabled?: () => void): void;
  },
): PointerOverlay {
  const { layer } = options;
  return new PointerOverlay({
    layer,
    document: options.document ?? document,
    window: context.window,
    rect: options.pointerRect ?? (() => layer.getBoundingClientRect()),
    coarse: context.coarse,
    createButton: (label, action, onDisabled) => {
      const button = context.createButton(label);
      if (action) context.track(button, action, label, onDisabled);
      return button;
    },
    surface: context.surface,
    rim: context.rim,
    playerIndex: options.playerIndex,
    controls,
    touchEvents: set.touchEvents,
    pc: set.pc,
    requestPause: options.onPointerPauseRequest,
    onFrame: options.onFrame,
  });
}
