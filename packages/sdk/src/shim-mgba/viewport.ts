import type { GameManifest, Viewport } from '@ogm/contracts';

/** The GBA framebuffer. */
export const GBA_SCREEN = { width: 240, height: 160 } as const;
/** Height kept clear for the host touch controls on a coarse pointer. */
export const TOUCH_ROW_PX = 140;
// The landscape host can place a 64px action 24px above the bottom safe edge, and a 132px d-pad 8px from either side.
const LANDSCAPE_ACTION_ROW_PX = 88;
const LANDSCAPE_CONTROL_GUTTER_PX = 140;

/** Fit the native framebuffer into the safe region while clearing the host touch controls. */
export function fitViewport(
  view: Viewport,
  touch: boolean,
  screen: { width: number; height: number } = GBA_SCREEN,
  controls?: GameManifest['inputs']['controls'],
) {
  const { safe } = view;
  const dpr = Number.isFinite(view.dpr) && view.dpr > 0 ? view.dpr : 1;
  const fitRegion = (sideGutter: number, bottomRow: number) => {
    const availableWidth = Math.max(0, view.w - (safe.left + safe.right + 2 * sideGutter));
    const availableHeight = Math.max(0, view.h - (safe.top + safe.bottom + bottomRow));
    const fit = Math.min(availableWidth / screen.width, availableHeight / screen.height);
    const deviceScale = Math.floor(fit * dpr);
    // Preserve the uniform fit for undersized viewports, even if device-pixel rounding would collapse it.
    const scale = fit >= 1 && deviceScale > 0 ? deviceScale / dpr : fit;
    const width = screen.width * scale;
    const height = screen.height * scale;
    const centered = (inset: number, available: number, size: number) => {
      const start = inset + (available - size) / 2;
      return Math.max(inset, Math.floor(start * dpr) / dpr);
    };
    return {
      width,
      height,
      left: centered(safe.left + sideGutter, availableWidth, width),
      top: centered(safe.top, availableHeight, height),
    };
  };
  const fullWidth = fitRegion(0, touch ? TOUCH_ROW_PX : 0);
  if (touch && view.orientation === 'landscape' && supportsCompactLandscape(controls)) {
    const betweenControls = fitRegion(LANDSCAPE_CONTROL_GUTTER_PX, LANDSCAPE_ACTION_ROW_PX);
    if (betweenControls.width > fullWidth.width) return betweenControls;
  }
  return fullWidth;
}

/** All declared sets may be selected by the game; unknown and above-stick layouts keep the original fit. */
function supportsCompactLandscape(controls: GameManifest['inputs']['controls']): boolean {
  if (!controls || Object.keys(controls).length === 0) return false;
  return Object.values(controls).every(
    (set) =>
      (set.layout === 'stick' || set.layout === 'dpad') &&
      set.buttons.every((button) => button.position === undefined || button.position === 'bottom-center'),
  );
}
