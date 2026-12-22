import { expect, it } from 'vitest';

import { createEngine } from '../templates/standalone/upstream/engine.js';

it('draws a visible fixture large enough to pass the boot gate', () => {
  const rectangles: number[][] = [];
  const context = { fillStyle: '', fillRect: (...rect: number[]) => rectangles.push(rect) };
  const engine = createEngine();
  engine.write([255, 0, 40]);
  engine.draw(context as unknown as CanvasRenderingContext2D);
  const [x, y, width, height] = rectangles.at(-1)!;
  const scale = Math.min(390 / 320, 844 / 180);
  const visible = Math.min(width!, 320 - x!) * Math.min(height!, 180 - y!) * scale ** 2;
  // The fitted canvas is letterboxed in the phone viewport; its colored area must still exceed 2% of the screenshot.
  expect(visible / (390 * 844)).toBeGreaterThan(0.02);
});
