import type { Viewport } from '@ogm/contracts';

import { fitFrame } from '../shim-core/web/fit.js';

/** Preserve the Emscripten canvas's bounded device-pixel backing size. */
export function fitEmscriptenViewport(view: Viewport, screen: { width: number; height: number }) {
  const { top, left, bottom, right } = view.safe;
  if (![view.w, view.h, top, left, bottom, right].every((value) => Number.isFinite(value) && value >= 0)) return;
  const fit = fitFrame(view, false, screen);
  if (fit.width <= 0 || fit.height <= 0) return;
  const dpr = Math.min(2, Number.isFinite(view.dpr) && view.dpr > 0 ? view.dpr : 1);
  return {
    ...fit,
    backingWidth: Math.max(1, Math.floor(fit.width * dpr)),
    backingHeight: Math.max(1, Math.floor(fit.height * dpr)),
  };
}
