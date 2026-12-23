import { afterEach, expect, it, vi } from 'vitest';

import { snapshotReportFrame } from './thumbnail.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function snapshotWithOutline(outlineStyle: string) {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 180));
  const nativeStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    if (pseudo) return { content: 'none' } as CSSStyleDeclaration;
    const style = nativeStyle(element);
    if (element === canvas) Object.defineProperty(style, 'outlineStyle', { value: outlineStyle });
    return style;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([255, 0, 0, 255]) }),
  } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('Worker', undefined);
  vi.stubGlobal('createImageBitmap', async () => ({ close: vi.fn() }));
  return snapshotReportFrame();
}

// The browser rings the focused canvas after any key press, so a keyboard player's reports had no stills (#3646).
it('keeps report stills while the browser shows its focus ring on the canvas', async () => {
  expect(await snapshotWithOutline('auto')).toBeDefined();
});

it('still declines a canvas the game outlines itself', async () => {
  expect(await snapshotWithOutline('solid')).toBeUndefined();
});
