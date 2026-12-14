import { expect, it } from 'vitest';
import type { Viewport } from '@ogm/contracts';
import { GBA_GAMEPLAY_CONTROLS, GBA_MENU_CONTROLS } from './manifest.js';
import { fitViewport, GBA_SCREEN, TOUCH_ROW_PX } from './viewport.js';

const compactControls = { gameplay: GBA_GAMEPLAY_CONTROLS, menu: GBA_MENU_CONTROLS };
const fit = (view: Viewport, touch: boolean) => fitViewport(view, touch, GBA_SCREEN, compactControls);

const phonePortrait: Viewport = {
  w: 390,
  h: 844,
  dpr: 3,
  orientation: 'portrait',
  safe: { left: 0, right: 0, top: 47, bottom: 34 },
};
const phoneLandscape: Viewport = {
  w: 844,
  h: 390,
  dpr: 3,
  orientation: 'landscape',
  safe: { left: 47, right: 47, top: 0, bottom: 21 },
};
const tablet: Viewport = {
  w: 820,
  h: 1180,
  dpr: 3,
  orientation: 'portrait',
  safe: { left: 0, right: 0, top: 24, bottom: 20 },
};

it.each([
  ['phone portrait', 1, phonePortrait, 240, 160],
  ['phone portrait', 2, phonePortrait, 360, 240],
  ['phone portrait', 3, phonePortrait, 320, 640 / 3],
  ['phone landscape', 1, phoneLandscape, 240, 160],
  ['phone landscape', 2, phoneLandscape, 360, 240],
  ['phone landscape', 3, phoneLandscape, 400, 800 / 3],
  ['tablet', 1, tablet, 720, 480],
  ['tablet', 2, tablet, 720, 480],
  ['tablet', 3, tablet, 800, 1600 / 3],
])('fits whole device pixels above the touch row on %s at DPR %d', (_name, dpr, view, width, height) => {
  const bounds = fit({ ...view, dpr }, true);
  expect(bounds.width).toBeCloseTo(width);
  expect(bounds.height).toBeCloseTo(height);
  for (const edge of [bounds.left, bounds.top, bounds.width, bounds.height]) {
    expect(edge * dpr).toBeCloseTo(Math.round(edge * dpr), 8);
  }
  expect(bounds.left).toBeGreaterThanOrEqual(view.safe.left);
  expect(bounds.left + bounds.width).toBeLessThanOrEqual(view.w - view.safe.right);
  expect(bounds.top).toBeGreaterThanOrEqual(view.safe.top);
  const bottomRow = view.orientation === 'landscape' && bounds.width > 320 ? 88 : TOUCH_ROW_PX;
  expect(bounds.top + bounds.height).toBeLessThanOrEqual(view.h - view.safe.bottom - bottomRow);
});

it('aligns a fractional safe-area viewport to device pixels when there is room', () => {
  const view = { ...phonePortrait, dpr: 1.25, safe: { ...phonePortrait.safe, left: 0.2, right: 0.8 } };
  const bounds = fit(view, true);
  expect(bounds.width).toBe(384);
  expect(view.dpr * bounds.left).toBeCloseTo(3, 8);
});

it('keeps fractional safe insets when pixel alignment would clip an exact fit', () => {
  const view = { ...phonePortrait, w: 241, dpr: 2, safe: { ...phonePortrait.safe, left: 0.2, right: 0.8 } };
  const bounds = fit(view, true);
  expect(bounds.left).toBe(view.safe.left);
  expect(bounds.width).toBe(240);
});

it('uses DPR 1 when the reported ratio is invalid', () => {
  expect(fit({ ...phonePortrait, dpr: 0 }, true)).toEqual(fit({ ...phonePortrait, dpr: 1 }, true));
});

it('keeps an undersized device framebuffer visible at low DPR', () => {
  const bounds = fit({ ...phonePortrait, w: 250, dpr: 0.75 }, true);
  expect(bounds.width).toBeCloseTo(250);
  expect(bounds.width / bounds.height).toBeCloseTo(1.5);
});
it('shrinks without stretching when the safe region is smaller than native size', () => {
  const bounds = fitViewport(
    { w: 180, h: 120, dpr: 1, orientation: 'landscape', safe: { left: 0, right: 0, top: 0, bottom: 0 } },
    false,
  );
  expect(bounds.width / bounds.height).toBe(1.5);
  expect(bounds.width).toBe(180);
});
it('scales a non-GBA framebuffer by whole steps too', () => {
  const bounds = fitViewport(
    { w: 1000, h: 1000, dpr: 1, orientation: 'landscape', safe: { left: 0, right: 0, top: 0, bottom: 0 } },
    false,
    { width: 160, height: 144 },
  );
  expect([bounds.width, bounds.height]).toEqual([960, 864]);
});

it('clears both resting stick positions and the action row in landscape', () => {
  const { left, top, width, height } = fit(phoneLandscape, true);
  expect(width).toBe(400);
  expect(left).toBeGreaterThanOrEqual(phoneLandscape.safe.left + 140);
  expect(left + width).toBeLessThanOrEqual(phoneLandscape.w - phoneLandscape.safe.right - 140);
  expect(top + height).toBeLessThanOrEqual(phoneLandscape.h - phoneLandscape.safe.bottom - 88);
});

it('uses the wider full-width fit when the landscape gutters would shrink it', () => {
  const view: Viewport = {
    w: 1180,
    h: 820,
    dpr: 3,
    orientation: 'landscape',
    safe: { left: 0, right: 0, top: 0, bottom: 0 },
  };
  const { width, top, height } = fit(view, true);
  expect(width).toBe(960);
  expect(fit(phoneLandscape, true).width).toBe(400);
  expect(top + height).toBeLessThanOrEqual(view.h - TOUCH_ROW_PX);
});

it('keeps the default host d-pad clear on narrow landscape viewports', () => {
  for (const [screenWidth, expectedWidth] of [
    [660, 320],
    [740, 400],
  ] as const) {
    const view: Viewport = {
      w: screenWidth,
      h: 360,
      dpr: 3,
      orientation: 'landscape',
      safe: { left: 0, right: 0, top: 0, bottom: 0 },
    };
    const { left, top, width, height } = fit(view, true);
    expect(width).toBe(expectedWidth);
    const padInnerEdge = 8 + 132;
    const padTop = view.h - 8 - 132;
    expect(left >= padInnerEdge || top + height <= padTop).toBe(true);
    expect(left + width <= view.w - padInnerEdge || top + height <= padTop).toBe(true);
  }
});

it('keeps a bottom-center action clear in landscape', () => {
  const view: Viewport = {
    w: 844,
    h: 347,
    dpr: 3,
    orientation: 'landscape',
    safe: { left: 0, right: 0, top: 0, bottom: 0 },
  };
  const centered = {
    ...GBA_GAMEPLAY_CONTROLS,
    buttons: [{ ...GBA_GAMEPLAY_CONTROLS.buttons[0]!, position: 'bottom-center' as const }],
  };
  const { top, height, width } = fitViewport(view, true, GBA_SCREEN, { gameplay: centered });
  expect(width).toBe(320);
  expect(top + height).toBeLessThanOrEqual(view.h - 24 - 64);
});

it('retains the conservative fit when any declared control set needs extra space', () => {
  const view: Viewport = {
    w: 844,
    h: 390,
    dpr: 3,
    orientation: 'landscape',
    safe: { left: 0, right: 0, top: 0, bottom: 0 },
  };
  const twoStick = { ...GBA_GAMEPLAY_CONTROLS, layout: 'two-stick' as const, secondStick: 'aim' };
  const { width } = fitViewport(view, true, GBA_SCREEN, { ...compactControls, other: twoStick });
  expect(width).toBe(320);
  expect(fit(view, true).width).toBe(400);
  const midButton = {
    ...GBA_GAMEPLAY_CONTROLS,
    buttons: [{ ...GBA_GAMEPLAY_CONTROLS.buttons[0]!, position: 'mid-right' as const }],
  };
  expect(fitViewport(view, true, GBA_SCREEN, { gameplay: midButton }).width).toBe(320);
  expect(fitViewport(view, true).width).toBe(320);
});
