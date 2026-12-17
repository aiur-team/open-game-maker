import type { GameManifest, Viewport } from '@ogm/contracts';

import { fitFrame } from '../shim-core/web/fit.js';

export { TOUCH_ROW_PX } from '../shim-core/web/fit.js';

/** The GBA framebuffer. */
export const GBA_SCREEN = { width: 240, height: 160 } as const;

/** Fit the native framebuffer into the safe region while clearing the host touch controls. */
export function fitViewport(
  view: Viewport,
  touch: boolean,
  screen: { width: number; height: number } = GBA_SCREEN,
  controls?: GameManifest['inputs']['controls'],
) {
  return fitFrame(view, touch, screen, controls, { integerScale: true });
}
